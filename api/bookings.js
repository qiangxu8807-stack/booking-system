// api/bookings.js
export default async function handler(req, res) {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'GET, POST, PUT, DELETE, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type');

  if (req.method === 'OPTIONS') return res.status(200).end();

  const BIN_ID = process.env.BOOKING_BIN_ID;
  const API_KEY = process.env.JSONBIN_KEY;

  if (!BIN_ID || !API_KEY) {
    return res.status(500).json({ error: 'Vercel 环境变量未配置' });
  }

  const baseUrl = `https://api.jsonbin.io/v3/b/${BIN_ID}`;
  const latestUrl = `${baseUrl}/latest`;

  // 通用：读取当前记录数组
  async function fetchCurrentRecords() {
    const response = await fetch(latestUrl, {
      headers: { 'X-Access-Key': API_KEY }
    });
    if (!response.ok) throw new Error(`读取 JSONBin 失败: ${response.status}`);
    const data = await response.json();
    return Array.isArray(data.record) ? data.record : [];
  }

  // 通用：覆盖写回 JSONBin
  async function saveRecords(records) {
    const putRes = await fetch(baseUrl, {
      method: 'PUT',
      headers: {
        'Content-Type': 'application/json',
        'X-Access-Key': API_KEY
      },
      body: JSON.stringify(records)
    });
    if (!putRes.ok) {
      const text = await putRes.text().catch(() => '');
      throw new Error(`写入 JSONBin 失败: ${putRes.status} ${text}`);
    }
  }

  try {
    // 1. GET
    if (req.method === 'GET') {
      const records = await fetchCurrentRecords();
      return res.status(200).json(records);
    }

    // 2. POST 新建预约
    if (req.method === 'POST') {
      const { platform, devices, date, time, name, phone, note, consumables } = req.body;
      const currentRecords = await fetchCurrentRecords();

      for (const device of devices) {
        const conflict = currentRecords.some(r =>
          r.platform === platform &&
          r.device === device &&
          r.date === date &&
          (r.time === '全天' || time === '全天' || r.time === time)
        );
        if (conflict) {
          return res.status(400).json({
            success: false,
            message: `设备 ${device} 在 ${date} ${time} 已被预约，请刷新后重试`
          });
        }
      }

      const safeConsumables = Array.isArray(consumables) ? consumables : [];

      const newRecords = devices.map(device => ({
        id: Date.now().toString() + Math.random().toString(36).substring(2, 6),
        platform,
        device,
        consumables: safeConsumables,
        date,
        time,
        name,
        phone,
        note,
        deviceStatus: '',
        consumableStatus: ''
      }));

      const updatedRecords = [...currentRecords, ...newRecords];
      await saveRecords(updatedRecords);

      return res.status(200).json({ success: true, message: '预约成功！' });
    }

    // 3. PUT 更新测试状态（解决 504 的关键）
    if (req.method === 'PUT') {
      const { ids, deviceStatus, consumableStatus } = req.body || {};
      const idList = Array.isArray(ids) ? ids.map(String) : [];

      if (!idList.length) {
        return res.status(400).json({ success: false, message: '缺少预约记录 ids' });
      }
      if (!deviceStatus || !consumableStatus) {
        return res.status(400).json({ success: false, message: '设备状态和耗材状态均为必填' });
      }

      const currentRecords = await fetchCurrentRecords();
      const idSet = new Set(idList);

      let updatedCount = 0;
      const updatedRecords = currentRecords.map(r => {
        if (idSet.has(String(r.id))) {
          updatedCount++;
          return { ...r, deviceStatus, consumableStatus };
        }
        return r;
      });

      if (updatedCount === 0) {
        return res.status(404).json({ success: false, message: '未找到对应预约记录' });
      }

      await saveRecords(updatedRecords);
      return res.status(200).json({ success: true, message: '状态已更新' });
    }

    // 4. DELETE
    if (req.method === 'DELETE') {
      const { id } = req.query;
      if (!id) return res.status(400).json({ success: false, message: '缺少预约ID' });

      const currentRecords = await fetchCurrentRecords();
      const updatedRecords = currentRecords.filter(r => String(r.id) !== String(id));

      if (currentRecords.length === updatedRecords.length) {
        return res.status(404).json({ success: false, message: '找不到该预约记录，可能已被取消' });
      }

      await saveRecords(updatedRecords);
      return res.status(200).json({ success: true, message: '已成功取消预约' });
    }

    return res.status(405).json({ success: false, message: '不支持的请求方法' });
  } catch (error) {
    console.error('API error:', error);
    return res.status(500).json({ success: false, message: error.message || '服务器内部错误' });
  }
}
