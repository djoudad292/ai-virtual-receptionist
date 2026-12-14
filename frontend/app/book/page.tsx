'use client'

import { useCallback, useEffect, useState } from 'react'
import Link from 'next/link'
import QRCode from 'qrcode'
import { CalendarCheck, Check, Clock, MapPin, MessageSquare, Phone, QrCode } from 'lucide-react'
import { SiteHeader } from '@/components/site-header'
import { WakeSplash } from '@/components/wake-splash'
import { DEMO_TENANT } from '@/lib/demo-conversation'
import {
  bookDemoSlot,
  getDemoAvailability,
  type DemoAvailability,
  type DemoBookedAppointment,
  type DemoSlot,
} from '@/lib/demo-api'
import { getDemoSessionId } from '@/lib/demo-session'
import { warmUpBackend } from '@/lib/api'
import { cn } from '@/lib/utils'

interface PickedSlot extends DemoSlot {
  dayLabel: string
}

/**
 * Public booking page (no login — clients only). Same live availability and
 * booking endpoints as the chat demo, so a booking made here shows up in the
 * admin dashboard and frees/occupies the exact same slots. The QR card is
 * the clinic-counter version of this page.
 */
export default function BookPage() {
  const [name, setName] = useState('')
  const [availability, setAvailability] = useState<DemoAvailability | null>(null)
  const [availState, setAvailState] = useState<'loading' | 'ready' | 'error'>('loading')
  const [picked, setPicked] = useState<PickedSlot | null>(null)
  const [booking, setBooking] = useState(false)
  const [error, setError] = useState('')
  const [booked, setBooked] = useState<DemoBookedAppointment | null>(null)
  const [qrDataUrl, setQrDataUrl] = useState<string | null>(null)
  const [selectedDayIdx, setSelectedDayIdx] = useState(0)
  // Start at the server-rendered value so first client render matches the
  // server HTML; the full origin is only filled in after mount (see effect).
  const [bookingUrl, setBookingUrl] = useState('/book')

  const load = useCallback(async () => {
    setAvailState('loading')
    setError('')
    try {
      await warmUpBackend()
      const data = await getDemoAvailability(7)
      setAvailability(data)
      setAvailState('ready')
    } catch {
      setAvailability(null)
      setAvailState('error')
    }
  }, [])

  useEffect(() => {
    void load()
  }, [load])

  // Keep the selected day in range whenever fresh availability arrives.
  useEffect(() => {
    if (availability && selectedDayIdx >= availability.days.length) {
      setSelectedDayIdx(0)
    }
  }, [availability, selectedDayIdx])

  useEffect(() => {
    setBookingUrl(`${window.location.origin}/book`)
  }, [])

  useEffect(() => {
    let alive = true
    QRCode.toDataURL(bookingUrl, { width: 280, margin: 2 })
      .then((url) => {
        if (alive) setQrDataUrl(url)
      })
      .catch(() => {})
    return () => {
      alive = false
    }
  }, [bookingUrl])

  const handleBook = async () => {
    if (!picked || booking) return
    if (!name.trim()) {
      setError('Please enter your name for the appointment.')
      return
    }
    setBooking(true)
    setError('')
    try {
      const { appointment } = await bookDemoSlot({
        sessionId: getDemoSessionId(),
        start: picked.start,
        name: name.trim(),
      })
      setBooked(appointment)
      setPicked(null)
      void load()
    } catch (err: any) {
      setError(`${err?.message || 'That time could not be saved.'} Pick another time below.`)
      void load()
    } finally {
      setBooking(false)
    }
  }

  return (
    <div id="main" tabIndex={-1} className="min-h-screen bg-bg text-fg outline-none">
      <WakeSplash />
      <SiteHeader />

      <main className="mx-auto max-w-5xl px-4 py-12 sm:py-16">
        <div className="grid gap-10 lg:grid-cols-[minmax(0,1fr)_19rem] lg:gap-12">
          <div className="min-w-0">
            <h1 className="font-display text-3xl font-semibold leading-tight tracking-tight text-fg sm:text-4xl">
              Book an appointment
            </h1>
            <p className="mt-4 max-w-md text-[15px] leading-relaxed text-fg-secondary">
              No account needed. Pick a time that is actually free — the practice team sees your booking
              straight away.
            </p>

            {booked ? (
              <div className="mt-8 rounded-2xl border border-border bg-surface p-6" role="status">
                <div className="flex items-center gap-3">
                  <span className="flex h-10 w-10 items-center justify-center rounded-full bg-primary text-primary-fg">
                    <Check className="h-5 w-5" />
                  </span>
                  <h2 className="text-xl font-semibold">Booked — thank you{booked.customerName ? `, ${booked.customerName}` : ''}</h2>
                </div>
                <p className="mt-3 text-[15px] leading-relaxed text-fg-secondary">
                  {booked.dayLabel} at {booked.time} (practice time). It is saved to this session and the
                  practice team can see it in their dashboard.
                </p>
                <button
                  type="button"
                  onClick={() => setBooked(null)}
                  className="mt-5 rounded-lg border border-border px-4 py-2 text-sm font-medium text-fg transition-colors hover:bg-secondary"
                >
                  Book another appointment
                </button>
              </div>
            ) : (
              <div className="mt-8 rounded-2xl border border-border bg-surface p-6">
                <label htmlFor="book-name" className="text-sm font-medium text-fg">
                  Your name
                </label>
                <input
                  id="book-name"
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  placeholder="e.g. Jane Smith"
                  autoComplete="name"
                  className="mt-2 w-full rounded-lg border border-border bg-bg px-3 py-2.5 text-sm text-fg outline-none focus:border-primary"
                />

                <p className="mt-6 text-sm font-medium text-fg">Pick a time</p>
                {availState === 'loading' && (
                  <div className="mt-3 min-h-48">
                    <p className="text-sm text-fg-muted">Loading free times…</p>
                    <div aria-hidden className="mt-4 space-y-5">
                      <div>
                        <div className="h-4 w-24 rounded bg-surface-alt" />
                        <div className="mt-2 flex flex-wrap gap-2">
                          <div className="h-10 w-20 rounded-lg bg-surface-alt" />
                          <div className="h-10 w-20 rounded-lg bg-surface-alt" />
                          <div className="h-10 w-20 rounded-lg bg-surface-alt" />
                        </div>
                      </div>
                      <div>
                        <div className="h-4 w-24 rounded bg-surface-alt" />
                        <div className="mt-2 flex flex-wrap gap-2">
                          <div className="h-10 w-20 rounded-lg bg-surface-alt" />
                          <div className="h-10 w-20 rounded-lg bg-surface-alt" />
                          <div className="h-10 w-20 rounded-lg bg-surface-alt" />
                        </div>
                      </div>
                    </div>
                  </div>
                )}
                {availState === 'error' && (
                  <div className="mt-3">
                    <p className="text-sm text-danger" role="alert">
                      We could not load free times right now.
                    </p>
                    <button
                      type="button"
                      onClick={() => void load()}
                      className="mt-2 rounded-lg border border-border px-3 py-1.5 text-xs font-medium text-fg transition-colors hover:bg-secondary"
                    >
                      Try again
                    </button>
                  </div>
                )}
                {availState === 'ready' && availability && (
                  <div className="mt-3">
                    <div
                      role="group"
                      aria-label="Choose a day"
                      className="-mx-1 flex gap-2 overflow-x-auto px-1 pb-2 pt-1"
                    >
                      {availability.days.map((day, idx) => {
                        const isSelected = idx === Math.min(selectedDayIdx, availability.days.length - 1)
                        return (
                          <button
                            key={day.date}
                            type="button"
                            aria-pressed={isSelected}
                            onClick={() => setSelectedDayIdx(idx)}
                            className={cn(
                              'inline-flex min-h-11 shrink-0 items-center justify-center whitespace-nowrap rounded-full border px-4 text-sm transition-colors focus-visible:outline-none focus-visible:ring-2 ring-primary/50',
                              isSelected
                                ? 'border-primary bg-primary font-medium text-primary-fg'
                                : 'border-border text-fg hover:border-primary hover:text-primary',
                            )}
                          >
                            {day.label}
                          </button>
                        )
                      })}
                    </div>

                    {(() => {
                      const day = availability.days[Math.min(selectedDayIdx, availability.days.length - 1)]
                      if (!day) return null
                      return day.slots.length === 0 ? (
                        <p className="mt-2 text-sm text-fg-muted">Fully booked</p>
                      ) : (
                        <div className="mt-2 flex flex-wrap gap-2">
                          {day.slots.map((slot) => {
                            const isPicked = picked?.start === slot.start
                            return (
                              <button
                                key={slot.start}
                                type="button"
                                aria-pressed={isPicked}
                                onClick={() => setPicked({ ...slot, dayLabel: day.label })}
                                className={cn(
                                  'inline-flex min-h-11 items-center justify-center rounded-lg border px-3 py-1.5 text-sm transition-colors focus-visible:outline-none focus-visible:ring-2 ring-primary/50',
                                  isPicked
                                    ? 'border-primary bg-primary font-medium text-primary-fg'
                                    : 'border-border text-fg hover:border-primary hover:text-primary',
                                )}
                              >
                                {slot.label}
                              </button>
                            )
                          })}
                        </div>
                      )
                    })()}

                    <p className="mt-4 text-xs text-fg-muted">
                      Times are at the practice ({availability.timezone}).
                    </p>
                  </div>
                )}

                {error && (
                  <p className="mt-4 text-sm text-danger" role="alert">
                    {error}
                  </p>
                )}

                <button
                  type="button"
                  disabled={!picked || booking}
                  onClick={() => void handleBook()}
                  className="mt-6 hidden items-center gap-2 rounded-lg bg-primary px-5 py-2.5 text-sm font-medium text-primary-fg transition-opacity disabled:cursor-not-allowed disabled:opacity-50 lg:inline-flex"
                >
                  <CalendarCheck className="h-4 w-4" />
                  {booking ? 'Booking…' : picked ? `Book ${picked.dayLabel} at ${picked.label}` : 'Pick a time first'}
                </button>
              </div>
            )}

            {!booked && (
              <div className="sticky bottom-3 z-20 mt-6 flex items-center justify-between gap-3 rounded-2xl border border-border bg-surface p-3 shadow-pop ring-1 ring-border lg:hidden">
                <p className="min-w-0 truncate text-sm text-fg-secondary" aria-live="polite">
                  {picked ? `${picked.dayLabel} · ${picked.label}` : 'Pick a time first'}
                </p>
                <button
                  type="button"
                  disabled={!picked || booking}
                  onClick={() => void handleBook()}
                  className="inline-flex shrink-0 items-center gap-2 rounded-lg bg-primary px-4 py-2.5 text-sm font-medium text-primary-fg transition-opacity disabled:cursor-not-allowed disabled:opacity-50"
                >
                  <CalendarCheck className="h-4 w-4" />
                  {booking ? 'Booking…' : 'Book'}
                </button>
              </div>
            )}

            <p className="mt-6 text-sm text-fg-muted">
              Prefer to chat?{' '}
              <Link href="/try" className="text-primary hover:underline">
                Talk to the AI receptionist instead →
              </Link>
            </p>
          </div>

          <aside className="space-y-6">
            <div className="rounded-2xl border border-border bg-surface p-6">
              <h2 className="text-base font-semibold">{DEMO_TENANT.name}</h2>
              <ul className="mt-3 space-y-2 text-sm text-fg-secondary">
                <li className="flex items-start gap-2">
                  <Clock className="mt-0.5 h-4 w-4 shrink-0 text-fg-muted" />
                  {DEMO_TENANT.hours} · Closed Sundays
                </li>
                <li className="flex items-start gap-2">
                  <MapPin className="mt-0.5 h-4 w-4 shrink-0 text-fg-muted" />
                  {DEMO_TENANT.address}
                </li>
                <li className="flex items-start gap-2">
                  <Phone className="mt-0.5 h-4 w-4 shrink-0 text-fg-muted" />
                  {DEMO_TENANT.phone}
                </li>
              </ul>
            </div>

            <div className="rounded-2xl border border-border bg-surface p-6 text-center">
              <h2 className="flex items-center justify-center gap-2 text-base font-semibold">
                <QrCode className="h-5 w-5 text-primary" />
                Scan to book
              </h2>
              <div className="mt-4 flex h-44 items-center justify-center">
                {qrDataUrl ? (
                  // eslint-disable-next-line @next/next/no-img-element
                  <img src={qrDataUrl} alt="QR code linking to this booking page" className="h-44 w-44" />
                ) : (
                  <p className="text-sm text-fg-muted">QR code loading…</p>
                )}
              </div>
              <p className="mt-3 text-sm text-fg-secondary">
                Point your phone camera here to open this page on your phone — the clinic-counter version.
              </p>
              <p className="mt-1 break-all text-xs text-fg-muted">{bookingUrl}</p>
            </div>

            <div className="rounded-2xl border border-border bg-surface p-6">
              <h2 className="flex items-center gap-2 text-base font-semibold">
                <MessageSquare className="h-5 w-5 text-primary" />
                Questions first?
              </h2>
              <p className="mt-2 text-sm leading-relaxed text-fg-secondary">
                The AI receptionist answers from the practice&apos;s own documents — hours, prices,
                treatments — day and night.
              </p>
              <Link
                href="/try"
                className="mt-3 inline-block rounded-lg border border-border px-4 py-2 text-sm font-medium text-fg transition-colors hover:bg-secondary"
              >
                Open the chat demo
              </Link>
            </div>
          </aside>
        </div>
      </main>
    </div>
  )
}
