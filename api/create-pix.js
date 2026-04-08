/**
 * api/create-pix.js
 * Função Serverless para Vercel - Cria transação PIX na AnubisPay
 * Refatorada para conformidade total com a documentação e tratamento de erros detalhado.
 */

module.exports = async (req, res) => {
  if (req.method !== 'POST') {
    return res.status(405).json({ error: 'Método não permitido' });
  }

  try {
    const body = req.body || {};
    console.log('[create-pix] Recebido no frontend:', JSON.stringify(body));

    const publicKey = process.env.ANUBISPAY_PUBLIC_KEY;
    const secretKey = process.env.ANUBISPAY_SECRET_KEY;

    if (!publicKey || !secretKey || publicKey === 'sua_public_key_aqui') {
      return res.status(500).json({ 
        error: 'Chaves AnubisPay não configuradas nas variáveis de ambiente.' 
      });
    }

    const auth = 'Basic ' + Buffer.from(`${publicKey}:${secretKey}`).toString('base64');

    // 1. Normalização do Cliente
    const cpfDigits = String(body.customer?.document || '').replace(/\D/g, '');
    const phoneDigits = String(body.customer?.phone || '').replace(/\D/g, '');
    const phone = (phoneDigits.length === 13 && phoneDigits.startsWith('55')) ? phoneDigits.substring(2) : phoneDigits;

    // 2. Mapeamento de Itens
    const items = (body.items || []).map(item => ({
      title: (item.name || item.title || 'Produto').substring(0, 255),
      quantity: Math.max(1, parseInt(item.quantity) || 1),
      unitPrice: Math.max(0, parseInt(item.unit_price || item.unitPrice) || 0),
      tangible: true
    }));

    if (items.length === 0) {
      return res.status(400).json({ error: 'Ao menos um item é obrigatório.' });
    }

    // 3. Montagem do Payload Final (Conforme Documentação)
    const anubisPayload = {
      amount: parseInt(body.amount),
      paymentMethod: 'pix',
      postbackUrl: process.env.ANUBISPAY_POSTBACK_URL || `${req.headers['x-forwarded-proto'] || 'https'}://${req.headers.host}/api/webhook`,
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
        expiresInDays: 1 // Conforme documentação: int32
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

    // Se a API retornou erro (como o 424), passamos os detalhes adiante
    if (responseStatus !== 200 && responseStatus !== 201) {
      return res.status(responseStatus).json({
        error: responseJson.message || responseJson.error || 'Erro na API AnubisPay',
        details: responseJson,
        status: responseStatus
      });
    }

    // Normalização para o Frontend em caso de Sucesso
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
    return res.status(500).json({ 
      error: 'Erro interno no servidor de checkout', 
      detail: err.message 
    });
  }
};
