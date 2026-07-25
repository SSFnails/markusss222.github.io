// Мгновенное уведомление мастеру в Telegram о новой заявке с сайта.
// ПОЛНОСТЬЮ отвязано от записи: вызывается вебхуком Supabase уже ПОСЛЕ сохранения.
// Если что-то здесь упадёт, на саму запись это никак не влияет.
export default async function handler(req, res) {
  if (req.method !== 'POST') return res.status(405).json({ ok: false })
  const secret = process.env.WEBHOOK_SECRET
  if (!secret || req.headers['x-webhook-secret'] !== secret) {
    return res.status(401).json({ ok: false })
  }
  const token = process.env.TELEGRAM_BOT_TOKEN
  const chatId = process.env.TELEGRAM_CHAT_ID
  if (!token || !chatId) return res.status(200).json({ ok: false, reason: 'not configured' })

  try {
    const body = typeof req.body === 'string' ? JSON.parse(req.body) : req.body
    const b = body?.record
    // шлём только по новым заявкам с сайта (self-booking), не по ручным записям мастера
    if (!b || body.type !== 'INSERT' || b.status !== 'new') {
      return res.status(200).json({ ok: true, skipped: true })
    }

    const url = process.env.VITE_SUPABASE_URL
    const key = process.env.SUPABASE_SECRET_KEY
    const h = { apikey: key, Authorization: `Bearer ${key}` }

    let name = 'Клиент'
    let tg = ''
    let phone = ''
    let allergy = false
    let allergyNote = ''
    if (b.client_id) {
      const c = await fetch(`${url}/rest/v1/clients?id=eq.${b.client_id}&select=name,telegram,phone,has_allergy,allergy_note`, { headers: h }).then((r) => r.json())
      if (c?.[0]) {
        name = c[0].name || name
        tg = c[0].telegram || ''
        phone = c[0].phone || ''
        allergy = c[0].has_allergy
        allergyNote = c[0].allergy_note || ''
      }
    }
    // делаем тег кликабельным: @username Telegram линкует сам
    if (tg && /^[a-zA-Z0-9_]+$/.test(tg)) tg = '@' + tg
    let service = 'решим на месте'
    if (b.service_id) {
      const s = await fetch(`${url}/rest/v1/services?id=eq.${b.service_id}&select=name`, { headers: h }).then((r) => r.json())
      if (s?.[0]) service = s[0].name
    }

    const time = (b.time || '').slice(0, 5)
    const lines = [
      'Новая заявка на маникюр',
      '',
      `${b.date} в ${time}`,
      `${name}${tg ? ' ' + tg : ''}${phone ? ', ' + phone : ''}`,
      `Услуга: ${service}${b.with_design ? ', с дизайном' : ''}`,
    ]
    if (b.price) lines.push(`Цена: ${b.price} р.`)
    if (allergy) lines.push(`⚠ Аллергия${allergyNote ? ': ' + allergyNote : ''} (дома кот)`)
    if (b.notes) lines.push(`Комментарий: ${b.notes}`)
    lines.push('', 'Подтверди или отмени прямо здесь:')
    const text = lines.join('\n')

    // кнопки: подтвердить/отменить прямо из бота, окошко закроется/освободится само
    const reply_markup = {
      inline_keyboard: [
        [
          { text: 'Подтвердить ✅', callback_data: `confirm:${b.id}` },
          { text: 'Отменить ❌', callback_data: `cancel:${b.id}` },
        ],
      ],
    }

    // получателей может быть несколько (мастер и Марк), список через запятую
    for (const id of chatId.split(',').map((s) => s.trim()).filter(Boolean)) {
      await fetch(`https://api.telegram.org/bot${token}/sendMessage`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ chat_id: id, text, reply_markup }),
      })
    }
    res.status(200).json({ ok: true })
  } catch (e) {
    // всегда 200, чтобы вебхук не уходил в бесконечные повторы
    res.status(200).json({ ok: false, error: String(e) })
  }
}
