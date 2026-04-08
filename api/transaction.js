/**
 * api/transaction.js
 * Função Serverless para Vercel - Consulta status de transação PIX na AnubisPay
 */

module.exports = async (req, res) => {
  // Apenas GET é permitido
  if (req.method !== 'GET') {
    return res.status(405).json({ error: 'Método não permitido' });
  }

  try {
    const { id } = req.query;

    if (!id) {
      return res.status(400).json({ error: 'ID da transação não fornecido' });
    }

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
    try { 
      json = JSON.parse(text); 
    } catch (e) { 
      json = { error: 'Resposta inválida da AnubisPay', raw: text }; 
    }

    // Normalizar resposta para o frontend (compatibilidade com checkout pages)
    if (json && json.id) {
      // Normalizar status para PAID se for paid ou approved
      if (json.status === 'paid' || json.status === 'approved') {
        json.status = 'PAID';
      }

      const pixObj = json.pix || {};
      
      // Adicionar campos de compatibilidade se necessário
      if (!json.transactionId) json.transactionId = json.id;
      if (!json.calculatedAmount) json.calculatedAmount = json.amount;
      if (!json.pixCode) json.pixCode = pixObj.qrcode || null;
      if (!json.pixQrCodeUrl) json.pixQrCodeUrl = json.secureUrl || null;
      
      // Manter estrutura original do PIX também
      if (pixObj && !pixObj.qr_code) pixObj.qr_code = pixObj.qrcode;
      if (pixObj && !pixObj.qr_code_url) pixObj.qr_code_url = json.secureUrl;
    }

    return res.status(response.status || 200).json(json);
  } catch (err) {
    console.error('[transaction] Erro:', err);
    return res.status(500).json({ error: 'Erro ao consultar transação', detail: String(err) });
  }
};
