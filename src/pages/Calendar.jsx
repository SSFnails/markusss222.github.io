import { useCallback, useEffect, useRef, useState } from 'react'
import { supabase } from '../lib/supabase'
import { useAutoRefresh } from '../lib/useAutoRefresh'
import { MONTHS, fmtDateFull, fmtTime, toISO, todayISO } from '../lib/format'
import { Btn, Card, Minion, MinionPeek, Spinner, StatusChip, inputCls } from '../ui'
import MonthSheet from '../MonthSheet'
import BookingForm from '../BookingForm'
import BookingDetails from '../BookingDetails'

const QUICK_TIMES = ['10:00', '12:00', '14:00', '16:00', '17:00', '18:00']

export default function Calendar() {
  const [cursor, setCursor] = useState(() => {
    const d = new Date()
    return new Date(d.getFullYear(), d.getMonth(), 1)
  })
  const [slots, setSlots] = useState([])
  const [bookings, setBookings] = useState([])
  const [loading, setLoading] = useState(true)
  const [day, setDay] = useState(todayISO())
  const [newTime, setNewTime] = useState('')
  const [formSlot, setFormSlot] = useState(null) // {date, slotId}
  const [selected, setSelected] = useState(null)
  const [error, setError] = useState('')
  const [monthOpen, setMonthOpen] = useState(true)
  const [monthBusy, setMonthBusy] = useState(false)

  const from = toISO(cursor)
  const to = toISO(new Date(cursor.getFullYear(), cursor.getMonth() + 1, 0))
  const monthKey = from.slice(0, 7)

  const seq = useRef(0)
  const load = useCallback(async () => {
    // при быстром листании месяцев старый ответ не должен перекрыть новый
    const my = ++seq.current
    const [s, b, m] = await Promise.all([
      supabase.from('slots').select('*').gte('date', from).lte('date', to).order('time'),
      supabase
        .from('bookings')
        .select('*, clients(*), services(*)')
        .gte('date', from)
        .lte('date', to)
        .in('status', ['new', 'confirmed', 'done', 'no_show'])
        .order('time'),
      supabase.from('month_settings').select('is_open').eq('month', monthKey).maybeSingle(),
    ])
    if (my !== seq.current) return
    setSlots(s.data || [])
    setBookings(b.data || [])
    // нет строки = месяц открыт
    setMonthOpen(m.data ? m.data.is_open : true)
    setLoading(false)
  }, [from, to, monthKey])

  useEffect(() => {
    setLoading(true)
    load()
  }, [load])

  useAutoRefresh(load, 45000)

  const byDay = {}
  for (const s of slots) (byDay[s.date] ||= []).push(s)

  const daySlots = byDay[day] || []
  const dayBookings = bookings.filter((b) => b.date === day)

  async function addSlot(time) {
    setError('')
    const { error: e } = await supabase.from('slots').insert({ date: day, time, status: 'free' })
    if (e) setError('Это время уже есть в этот день.')
    else load()
    setNewTime('')
  }

  async function removeSlot(slot) {
    if (slot.status === 'busy') return
    await supabase.from('slots').delete().eq('id', slot.id)
    load()
  }

  async function toggleBlock(slot) {
    const status = slot.status === 'blocked' ? 'free' : 'blocked'
    await supabase.from('slots').update({ status }).eq('id', slot.id)
    load()
  }

  // открыть или скрыть весь месяц от клиенток. Окошки при этом не меняются.
  async function toggleMonth() {
    if (monthBusy) return
    setMonthBusy(true)
    setError('')
    const next = !monthOpen
    const { error: e } = await supabase
      .from('month_settings')
      .upsert({ month: monthKey, is_open: next, updated_at: new Date().toISOString() }, { onConflict: 'month' })
    setMonthBusy(false)
    if (e) {
      setError('Не получилось переключить месяц, попробуй ещё раз.')
      return
    }
    setMonthOpen(next)
  }

  function shiftMonth(n) {
    setCursor(new Date(cursor.getFullYear(), cursor.getMonth() + n, 1))
  }

  return (
    <div className="pt-2">
      {loading ? (
        <Spinner />
      ) : (
        <>
          <MonthSheet
            cursor={cursor}
            onShift={shiftMonth}
            byDate={byDay}
            selected={day}
            onPickDay={setDay}
            pickableEmpty
            closed={!monthOpen}
          />

          <Card className={`mt-5 flex items-center justify-between gap-3 ${monthOpen ? '' : '!border-gold/50 !bg-gold/10'}`}>
            <div>
              <div className="font-medium">
                <span className="capitalize">{MONTHS[cursor.getMonth()]}</span>{' '}
                {monthOpen ? 'открыт для записи' : 'скрыт от клиенток'}
              </div>
              <div className="mt-0.5 text-sm leading-relaxed text-cream-dim">
                {monthOpen
                  ? 'Клиентки видят свободные окошки этого месяца и могут записаться.'
                  : 'Окошки на месте, но клиентки их не видят. Спокойно расставь время и открой, когда будешь готова.'}
              </div>
            </div>
            <Btn
              kind={monthOpen ? 'ghost' : 'primary'}
              onClick={toggleMonth}
              disabled={monthBusy}
              className="shrink-0 !py-2"
            >
              {monthBusy ? '...' : monthOpen ? 'Закрыть' : 'Открыть'}
            </Btn>
          </Card>

          <div className="mt-6">
            <div className="flex items-center justify-between">
              <h2 className="font-display text-xl">{fmtDateFull(day)}</h2>
              <Btn onClick={() => setFormSlot({ date: day, slotId: null })} className="!py-2">
                + Записать
              </Btn>
            </div>

            <div className="mt-3 space-y-2">
              {daySlots.length === 0 && (
                <div className="flex flex-col items-center gap-2 py-5">
                  <Minion size={70} mood="sleep" />
                  <p className="text-sm text-cream-dim">В этот день окошек нет, выходной. Добавь время ниже, если работаешь.</p>
                </div>
              )}
              {daySlots.map((s) => {
                const booking = bookings.find((b) => b.id === s.booking_id)
                return (
                  <Card key={s.id} className="flex items-center justify-between !py-3">
                    <div className="flex items-center gap-3">
                      <span className={`font-display text-xl ${s.status === 'blocked' ? 'text-cream-dim line-through' : 'text-gold'}`}>
                        {fmtTime(s.time)}
                      </span>
                      {s.status === 'free' && <span className="text-sm text-ok">свободно</span>}
                      {s.status === 'blocked' && <span className="text-sm text-cream-dim">заблокировано</span>}
                      {(s.status === 'busy' || s.status === 'pending') && booking && (
                        <button className="text-left text-sm text-cream underline decoration-gold/40 underline-offset-4" onClick={() => setSelected(booking)}>
                          {booking.clients?.name || 'запись'}
                          {s.status === 'pending' && <span className="block text-xs text-gold no-underline">ждёт подтверждения</span>}
                        </button>
                      )}
                    </div>
                    <div className="flex items-center gap-1.5">
                      {s.status === 'free' && (
                        <Btn kind="primary" className="!px-3 !py-1.5 text-xs" onClick={() => setFormSlot({ date: day, slotId: s.id })}>
                          записать
                        </Btn>
                      )}
                      {(s.status === 'free' || s.status === 'blocked') && (
                        <>
                          <button onClick={() => toggleBlock(s)} className="rounded-lg bg-espresso px-2.5 py-1.5 text-xs text-cream-dim">
                            {s.status === 'blocked' ? 'открыть' : 'закрыть'}
                          </button>
                          <button onClick={() => removeSlot(s)} className="rounded-lg bg-espresso px-2.5 py-1.5 text-xs text-danger">
                            удалить
                          </button>
                        </>
                      )}
                    </div>
                  </Card>
                )
              })}
            </div>

            <div className="mt-4">
              <span className="mb-2 block text-xs uppercase tracking-wider text-cream-dim">Добавить окошко</span>
              <div className="flex flex-wrap gap-2">
                {QUICK_TIMES.filter((t) => !daySlots.some((s) => fmtTime(s.time) === t)).map((t) => (
                  <button key={t} onClick={() => addSlot(t)} className="rounded-lg border border-gold/40 px-3.5 py-2 text-sm text-gold active:bg-gold/10">
                    {t}
                  </button>
                ))}
              </div>
              <div className="mt-2 flex max-w-56 gap-2">
                <input type="time" className={inputCls} value={newTime} onChange={(e) => setNewTime(e.target.value)} />
                <Btn kind="ghost" className="shrink-0" onClick={() => newTime && addSlot(newTime)}>
                  +
                </Btn>
              </div>
              {error && <p className="mt-2 text-sm text-danger">{error}</p>}
            </div>

            {dayBookings.length > 0 && (
              <div className="mt-5 space-y-2">
                <span className="block text-xs uppercase tracking-wider text-cream-dim">Записи в этот день</span>
                {dayBookings.map((b) => (
                  <Card key={b.id} onClick={() => setSelected(b)} className="flex items-center justify-between !py-3">
                    <span>
                      <span className="font-display text-lg text-gold">{fmtTime(b.time)}</span>
                      <span className="ml-3 font-medium">{b.clients?.name || 'Без имени'}</span>
                      {b.clients?.has_allergy && <span className="ml-2 text-xs text-danger">аллергия</span>}
                    </span>
                    <StatusChip status={b.status} />
                  </Card>
                ))}
              </div>
            )}

            <div className="mt-8 flex justify-center pb-2">
              <MinionPeek width={120} />
            </div>
          </div>
        </>
      )}

      {formSlot && (
        <BookingForm
          defaultDate={formSlot.date}
          defaultSlotId={formSlot.slotId}
          onClose={() => setFormSlot(null)}
          onSaved={() => {
            setFormSlot(null)
            load()
          }}
        />
      )}
      {selected && (
        <BookingDetails
          booking={selected}
          onClose={() => setSelected(null)}
          onChanged={() => {
            setSelected(null)
            load()
          }}
        />
      )}
    </div>
  )
}
