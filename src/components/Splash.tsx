import { useEffect, useRef, useState } from 'react'

export interface SplashProps {
  dark: boolean
  onPhaseChange?: (phase: 'active' | 'exiting' | 'done') => void
  onDone: () => void
}

const HOLD_MS = 1250
const EXIT_MS = 220
const COOLDOWN_MS = 4 * 60 * 60 * 1000

export function shouldShowSplash(reducedMotion: boolean): boolean {
  if (reducedMotion) return false
  if (typeof window === 'undefined') return false
  if (matchMedia('(prefers-reduced-motion: reduce)').matches) return false
  if (navigator.webdriver || /Headless/i.test(navigator.userAgent)) return false
  try {
    const seen = Number(localStorage.getItem('astrashell.splash.seen') || 0)
    if (Number.isFinite(seen) && seen > 0 && Date.now() - seen < COOLDOWN_MS) return false
  } catch { /* storage may be unavailable */ }
  return true
}

export function markSplashSeen(): void {
  try {
    localStorage.setItem('astrashell.splash.seen', String(Date.now()))
  } catch {
    // ignore storage errors
  }
}

export function Splash({ dark, onPhaseChange, onDone }: SplashProps) {
  const [phase, setPhase] = useState<'active' | 'exiting'>('active')
  const [visible, setVisible] = useState(() => !document.hidden)
  const exitingRef = useRef(false)
  const doneRef = useRef(false)
  const onDoneRef = useRef(onDone)
  const onPhaseRef = useRef(onPhaseChange)
  onDoneRef.current = onDone
  onPhaseRef.current = onPhaseChange

  const finish = useRef(() => {
    if (doneRef.current) return
    doneRef.current = true
    onPhaseRef.current?.('done')
    onDoneRef.current()
  })

  const triggerExit = useRef(() => {
    if (exitingRef.current) return
    exitingRef.current = true
    setPhase('exiting')
    onPhaseRef.current?.('exiting')
    window.dispatchEvent(new Event('splashdone'))
    window.setTimeout(() => finish.current(), EXIT_MS)
  })

  useEffect(() => {
    onPhaseRef.current?.('active')
  }, [])

  useEffect(() => {
    if (!document.hidden) {
      setVisible(true)
      const holdTimer = window.setTimeout(() => triggerExit.current(), HOLD_MS)
      return () => window.clearTimeout(holdTimer)
    }
    const onVis = () => {
      if (!document.hidden) setVisible(true)
    }
    document.addEventListener('visibilitychange', onVis)
    const hiddenGuard = window.setTimeout(() => {
      if (document.hidden) finish.current()
    }, 500)
    return () => {
      document.removeEventListener('visibilitychange', onVis)
      window.clearTimeout(hiddenGuard)
    }
  }, [visible])

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape' || e.key === ' ' || e.key === 'Enter') {
        e.preventDefault()
        e.stopPropagation()
        triggerExit.current()
      }
    }
    window.addEventListener('keydown', onKey, true)
    return () => window.removeEventListener('keydown', onKey, true)
  }, [])

  const fg = dark ? '#EAE8E3' : '#1F1E1D'

  return (
    <div
      className={`splash-layer${dark ? '' : ' light'}${phase === 'exiting' ? ' exiting' : ''}${!visible ? ' passive' : ''}`}
      role="img"
      aria-label="AstraShell"
      onClick={() => triggerExit.current()}
    >
      <svg
        className="splash-logo"
        width="76"
        height="76"
        viewBox="0 0 128 128"
        fill="none"
        aria-hidden="true"
      >
        <path
          d="M28 92 62 33 96 92"
          stroke={fg}
          strokeWidth="13.5"
          strokeLinecap="round"
          strokeLinejoin="round"
        />
        <path
          d="M57 92H73"
          stroke={fg}
          strokeWidth="11.5"
          strokeLinecap="round"
        />
        <path
          d="M98 20q2 14 16 16-14 2-16 16-2-14-16-16 14-2 16-16Z"
          fill={fg}
        />
      </svg>
    </div>
  )
}
