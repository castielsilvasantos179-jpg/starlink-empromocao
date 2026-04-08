/**
 * api/routes.js
 * Rotas de API para pagamentos PIX via AnubisPay
 * Refatorada para conformidade total com a documentação e tratamento de erros detalhado.
 */

const express = require('express');
const router = express.Router();

// ─── POST /api/create-pix ────────────────────────────────────────────────────
router.post('/create-pix', async (req, res) => {
  try {
    const body = req.body || {};
    console.log('[create-pix] Recebido:', JSON.stringify(body));

    const publicKey = process.env.ANUBISPAY_PUBLIC_KEY;
    const secretKey = process.env.ANUBISPAY_SECRET_KEY;

    if (!publicKey || !secretKey || publicKey === 'sua_public_key_aqui') {
      return res.status(500).json({ error: 'Chaves AnubisPay não configuradas.' });
    }

    const auth = 'Basic ' + Buffer.from(`${publicKey}:${secretKey}`).toString('base64');

    const cpfDigits = String(body.customer?.document || '').replace(/\D/g, '');
    const phoneDigits = String(body.customer?.phone || '').replace(/\D/g, '');
    const phone = (phoneDigits.length === 13 && phoneDigits.startsWith('55')) ? phoneDigits.substring(2) : phoneDigits;

    const items = (body.items || []).map(item => ({
      title: (item.name || item.title || 'Produto').substring(0, 255),
      quantity: Math.max(1, parseInt(item.quantity) || 1),
      unitPrice: Math.max(0, parseInt(item.unit_price || item.unitPrice) || 0),
      tangible: true
    }));

    if (items.length === 0) {
      return res.status(400).json({ error: 'Ao menos um item é obrigatório.' });
    }

    const anubisPayload = {
      amount: parseInt(body.amount),
      paymentMethod: 'pix',
      postbackUrl: process.env.ANUBISPAY_POSTBACK_URL || `http://localhost:${process.env.PORT || 3000}/webhook/payment`,
      customer: {
        name: (body.customer?.name || 'Cliente').substring(0, 255),
        email: body.customer?.email || '',
        phone: phone.substring(0, 11),
        document: {
          type: cpfDigits.length === 11 ? 'cpf' : 'cnpj',
          number: cpfDigits
        }
      },
      items: items,
      shipping: {
        fee: 0,
        address: {
          street: (body.shipping?.street || '').substring(0, 255),
          streetNumber: String(body.shipping?.street_number || body.shipping?.streetNumber || 'S/N').substring(0, 20),
          neighborhood: (body.shipping?.neighborhood || '').substring(0, 255),
          city: (body.shipping?.city || '').substring(0, 255),
          state: (body.shipping?.state || '').substring(0, 2).toUpperCase(),
          zipCode: String(body.shipping?.zip_code || body.shipping?.zipCode || '').replace(/\D/g, '').substring(0, 8),
          country: 'BR',
          complement: (body.shipping?.complement || '').substring(0, 255)
        }
      },
      pix: {
        expiresInDays: 1
      },
      metadata: JSON.stringify(body.metadata || { product: 'Starlink' }),
      externalRef: body.externalRef || `ORD-${Date.now()}`
    };

    console.log('[create-pix] Enviando para AnubisPay:', JSON.stringify(anubisPayload));

    const response = await fetch('https://api.anubispay.com.br/v1/transactions', {
      method: 'POST',
      headers: {
        'Authorization': auth,
        'Content-Type': 'application/json',
        'Accept': 'application/json'
      },
      body: JSON.stringify(anubisPayload)
    });

    const responseStatus = response.status;
    const responseText = await response.text();
    console.log(`[create-pix] Resposta AnubisPay (${responseStatus}):`, responseText);

    let responseJson;
    try {
      responseJson = JSON.parse(responseText);
    } catch (e) {
      responseJson = { error: 'Erro ao processar resposta da API', raw: responseText };
    }

    if (responseStatus !== 200 && responseStatus !== 201) {
      return res.status(responseStatus).json({
        error: responseJson.message || responseJson.error || 'Erro na API AnubisPay',
        details: responseJson,
        status: responseStatus
      });
    }

    const pixObj = responseJson.pix || {};
    const normalizedResponse = {
      ...responseJson,
      transactionId: responseJson.id,
      calculatedAmount: responseJson.amount,
      pixCode: pixObj.qrcode || pixObj.qr_code || null,
      pixQrCodeUrl: pixObj.qrcode_url || pixObj.qr_code_url || 
                    (pixObj.qrcode ? `https://api.qrserver.com/v1/create-qr-code/?size=250x250&data=${encodeURIComponent(pixObj.qrcode)}` : null)
    };

    return res.status(200).json(normalizedResponse);

  } catch (err) {
    console.error('[create-pix] Erro Crítico:', err);
    return res.status(500).json({ error: 'Erro interno', detail: err.message });
  }
});

// ─── GET /api/transaction/:id ────────────────────────────────────────────────
router.get('/transaction/:id', async (req, res) => {
  try {
    const { id } = req.params;
    const publicKey = process.env.ANUBISPAY_PUBLIC_KEY;
    const secretKey = process.env.ANUBISPAY_SECRET_KEY;
    
    if (!publicKey || !secretKey) {
      return res.status(500).json({ error: 'Chaves AnubisPay não configuradas' });
    }
    
    const auth = 'Basic ' + Buffer.from(`${publicKey}:${secretKey}`).toString('base64');

    const response = await fetch(`https://api.anubispay.com.br/v1/transactions/${id}`, {
      method: 'GET',
      headers: {
        'Authorization': auth,
        'Accept': 'application/json'
      }
    });

    const text = await response.text();
    let json;
    try { json = JSON.parse(text); } catch (e) { json = { raw: text }; }
    
    if (json && json.id) {
      if (json.status === 'paid' || json.status === 'approved') {
        json.status = 'PAID';
      }

      const pixObj = json.pix || {};
      if (!json.transactionId) json.transactionId = json.id;
      if (!json.calculatedAmount) json.calculatedAmount = json.amount;
      if (!json.pixCode) json.pixCode = pixObj.qrcode || pixObj.qr_code || null;
      if (!json.pixQrCodeUrl) {
        json.pixQrCodeUrl = pixObj.qrcode_url || pixObj.qr_code_url || 
                           (pixObj.qrcode ? `https://api.qrserver.com/v1/create-qr-code/?size=250x250&data=${encodeURIComponent(pixObj.qrcode)}` : null);
      }
    }
    
    return res.status(response.status || 200).json(json);
  } catch (err) {
    return res.status(500).json({ error: 'Erro ao consultar transação', detail: err.message });
  }
});

module.exports = router;
