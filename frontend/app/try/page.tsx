'use client'

import Link from 'next/link'
import dynamic from 'next/dynamic'
import { Check } from 'lucide-react'
import { DemoChat } from '@/components/demo-chat'
import { SiteHeader } from '@/components/site-header'
import { WakeSplash } from '@/components/wake-splash'
import { DemoIntake } from '@/components/demo-intake'

const PORTFOLIO_URL = 'https://djaouad.is-a.dev'

// Below the fold: keep DemoUpload out of the initial bundle. Its wrapping
// section in the page keeps its own spacing, so loading it lazily does not
// shift the content seen on first paint.
const DemoUpload = dynamic(
  () => import('@/components/demo-upload').then((mod) => mod.DemoUpload),
  { ssr: false },
)

const WORTH_TRYING = [
  {
    ask: 'What are your opening hours?',
    does: 'Reads them back from the practice profile, including the Saturday and the closed days.',
  },
  {
    ask: 'I want to book an appointment',
    does: 'Takes the name, offers two free slots, asks for a number, then confirms the booking.',
  },
  {
    ask: 'Tap the mic and ask with your voice',
    does: 'Toggle Talk, speak your question, and hear the answer back with a live subtitle — voice stays on-device.',
  },
  {
    ask: 'My tooth is broken and it hurts',
    does: 'Checks the red flags first and gives you the phone number instead of offering a slot.',
  },
  {
    ask: 'Put me through to a person',
    does: 'Hands over rather than guessing, and says roughly how long the wait is.',
  },
  {
    ask: 'How much is a check-up?',
    does: 'Answers with the prices it was given, and offers to book if you want to go ahead.',
  },
]

export default function TryPage() {
  return (
    <div id="main" tabIndex={-1} className="min-h-screen bg-bg text-fg outline-none">
      <WakeSplash />
      <SiteHeader />

      <main>
        <div className="flex flex-col">
        {/* Chat first in the DOM (and first on mobile); lg:order restores the
            desktop arrangement (intake on top, intro left / chat right). */}
        <section className="order-1 mx-auto w-full max-w-5xl px-4 py-12 sm:py-16 lg:order-2">
          <div className="grid gap-10 lg:grid-cols-[minmax(0,1fr)_minmax(0,26rem)] lg:gap-12">
            <div id="demo" className="min-w-0 scroll-mt-28 lg:order-2">
              <DemoChat className="shadow-pop ring-1 ring-border" />
            </div>

            <div className="min-w-0 lg:order-1 lg:sticky lg:top-24 lg:self-start">
              <h1 className="max-w-xl font-display text-3xl font-semibold leading-tight tracking-tight text-fg sm:text-4xl">
                Talk to it yourself
              </h1>
              <p className="mt-4 max-w-md text-sm leading-relaxed text-fg-secondary sm:text-[15px]">
                This is the same conversation your visitors get, for a sample dental practice in Bristol. Use the
                buttons, type your own question, or toggle Talk and ask out loud — it answers by voice with live
                subtitles. Answers use the live knowledge base when the API is reachable, with built-in demo rules as
                the offline fallback.
              </p>

              <h2 className="mt-10 text-sm font-semibold tracking-tight">Worth trying</h2>
              <ol className="mt-2 divide-y divide-border">
                 {WORTH_TRYING.map((item, i) => (
                   <li key={item.ask} className="flex gap-4 py-4">
                     <span aria-hidden className="font-display text-lg leading-snug text-accent">{i + 1}</span>
                     <div className="min-w-0">
                       <button
                         type="button"
                         onClick={() => {
                           window.dispatchEvent(new CustomEvent('demo:ask', { detail: item.ask }))
                           const demo = document.getElementById('demo')
                           if (demo) demo.scrollIntoView({ behavior: 'smooth', block: 'start' })
                         }}
                         className="text-left text-sm font-semibold text-fg-secondary hover:text-fg"
                       >
                         {item.ask}
                       </button>
                       <p className="mt-1 text-sm leading-relaxed text-fg-muted">{item.does}</p>
                     </div>
                   </li>
                 ))}
              </ol>

              <ul className="mt-8 space-y-2 text-sm text-fg-muted">
                {['Finished the booking? Hit reset and run it again', 'Every answer comes from the practice notes, not a guess'].map(
                  (point) => (
                    <li key={point} className="flex items-center gap-2">
                      <Check aria-hidden className="h-4 w-4 shrink-0 text-primary" />
                      {point}
                    </li>
                  ),
                )}
              </ul>
            </div>
          </div>
        </section>

        <section className="order-2 mx-auto w-full max-w-5xl px-4 py-12 sm:py-16 lg:order-1">
          <DemoIntake />
        </section>
        </div>

        <section className="border-t border-border px-4 py-10">
          <div className="mx-auto max-w-5xl">
            <p className="text-[15px] leading-relaxed text-fg-secondary">
              This is the practice side of the product. Point your own version at your documents and it answers the same
              way, with the prices and hours you gave it.
            </p>
            <Link
              href="/"
              className="mt-4 inline-block border border-border px-4 py-2 text-sm text-fg-secondary transition-colors hover:border-border-strong hover:text-fg"
            >
              How it works
            </Link>{' '}
            <Link
              href="/book"
              className="mt-4 inline-block border border-border px-4 py-2 text-sm text-fg-secondary transition-colors hover:border-border-strong hover:text-fg"
            >
              Booking page + QR code
            </Link>
          </div>
        </section>

        <section className="border-t border-border px-4 py-10">
          <div className="mx-auto max-w-5xl">
            <DemoUpload />
          </div>
        </section>
      </main>

      <footer className="border-t border-border px-4 py-6 text-xs text-fg-muted">
        <div className="mx-auto flex max-w-5xl flex-col gap-1 sm:flex-row sm:items-center sm:justify-between">
          <span>Receptionist · {new Date().getFullYear()}</span>
          <span>
            Built by Djaouad Frih · Want this for your business?{' '}
            <a href={PORTFOLIO_URL} target="_blank" rel="noopener noreferrer" className="text-fg-secondary underline underline-offset-2 hover:text-fg">
              {PORTFOLIO_URL}
            </a>
          </span>
        </div>
      </footer>
    </div>
  )
}
