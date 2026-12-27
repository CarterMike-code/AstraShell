import { uiText } from '../core/ui-text'
import { useEffect, useId, useRef, useState } from 'react'

export type GorkMood = 'idle' | 'typing' | 'thinking' | 'awaiting' | 'happy' | 'error'
type Expression =
  | 'neutral'
  | 'curious'
  | 'happy'
  | 'wink'
  | 'sparkle'
  | 'thinking'
  | 'surprised'
  | 'dizzy'
  | 'sleepy'
  | 'proud'
  | 'error'

interface GorkOrbProps {
  mood: GorkMood
  reducedMotion?: boolean
  locale?: import('../core/i18n').Locale
  statusText?: string
  onPoke?: () => void
}

type Quat = [number, number, number, number] // [w, x, y, z]

interface EyeProj {
  x: number
  y: number
  z: number
  ux: number
  uy: number
  vx: number
  vy: number
  opacity: number
  visible: boolean
}

const CX = 32
const CY = 32
const SPHERE_R = 24.2
const EYE_HALF_YAW = 0.305 // Balanced spacing (~30% of sphere width) — never pinched like a pause icon
const EYE_BASE_PITCH = -0.025 // Very slight lift above equator for warm, natural face proportions
const MAX_GAZE_RAD = 0.56 // Smooth circular gaze cone (~32°) so eyes never crush into the corner

const Q_IDENTITY: Quat = [1, 0, 0, 0]

function qNorm(q: Quat): Quat {
  const len = Math.hypot(q[0], q[1], q[2], q[3]) || 1
  return [q[0] / len, q[1] / len, q[2] / len, q[3] / len]
}

function qMul(a: Quat, b: Quat): Quat {
  return [
    a[0] * b[0] - a[1] * b[1] - a[2] * b[2] - a[3] * b[3],
    a[0] * b[1] + a[1] * b[0] + a[2] * b[3] - a[3] * b[2],
    a[0] * b[2] - a[1] * b[3] + a[2] * b[0] + a[3] * b[1],
    a[0] * b[3] + a[1] * b[2] - a[2] * b[1] + a[3] * b[0],
  ]
}

function qAxisAngle(ax: number, ay: number, az: number, rad: number): Quat {
  const len = Math.hypot(ax, ay, az)
  if (len < 1e-6 || Math.abs(rad) < 1e-6) return Q_IDENTITY
  const half = rad * 0.5
  const s = Math.sin(half) / len
  return [Math.cos(half), ax * s, ay * s, az * s]
}

/** Shortest-arc quaternion rotating +Z (0,0,1) toward screen direction (gx, gy) by angle hypot(gx, gy), with optional Z-roll. */
function qFromGaze(gx: number, gy: number, rollRad = 0): Quat {
  const angle = Math.hypot(gx, gy)
  // Cross product (0,0,1) x (dx,dy,0) = (-dy, dx, 0) rotates +Z toward (dx, dy) in SVG coords (+X right, +Y down)
  const qGaze = angle > 1e-5 ? qAxisAngle(-gy / angle, gx / angle, 0, angle) : Q_IDENTITY
  if (Math.abs(rollRad) < 1e-5) return qGaze
  return qMul(qGaze, qAxisAngle(0, 0, 1, rollRad))
}

function qSlerp(a: Quat, b: Quat, t: number): Quat {
  let dot = a[0] * b[0] + a[1] * b[1] + a[2] * b[2] + a[3] * b[3]
  let b0 = b[0], b1 = b[1], b2 = b[2], b3 = b[3]
  if (dot < 0) {
    dot = -dot
    b0 = -b0; b1 = -b1; b2 = -b2; b3 = -b3
  }
  if (dot > 0.9995) {
    return qNorm([
      a[0] + (b0 - a[0]) * t,
      a[1] + (b1 - a[1]) * t,
      a[2] + (b2 - a[2]) * t,
      a[3] + (b3 - a[3]) * t,
    ])
  }
  const theta0 = Math.acos(Math.min(1, dot))
  const sin0 = Math.sin(theta0)
  const s0 = Math.sin((1 - t) * theta0) / sin0
  const s1 = Math.sin(t * theta0) / sin0
  return [
    s0 * a[0] + s1 * b0,
    s0 * a[1] + s1 * b1,
    s0 * a[2] + s1 * b2,
    s0 * a[3] + s1 * b3,
  ]
}

/** Rotate a 3D vector by unit quaternion q. */
function qRotateVec(q: Quat, vx: number, vy: number, vz: number): [number, number, number] {
  const [w, x, y, z] = q
  const tx = 2 * (y * vz - z * vy)
  const ty = 2 * (z * vx - x * vz)
  const tz = 2 * (x * vy - y * vx)
  return [
    vx + w * tx + (y * tz - z * ty),
    vy + w * ty + (z * tx - x * tz),
    vz + w * tz + (x * ty - y * tx),
  ]
}

/**
 * Exact 3D tangent-plane orthographic projection for an eye at spherical coords (localYaw, localPitch).
 * Produces an exact 2D SVG affine matrix(ux, uy, vx, vy, x, y) so eyes hug the sphere's curvature naturally at all 360° angles.
 */
function projectEye(localYaw: number, localPitch: number, q: Quat): EyeProj {
  const cl = Math.cos(localYaw), sl = Math.sin(localYaw)
  const cp = Math.cos(localPitch), sp = Math.sin(localPitch)

  // Orthonormal surface basis on unit sphere: outward normal n0, local right u0, local down v0
  const [nx, ny, nz] = qRotateVec(q, sl * cp, sp, cl * cp)
  const [ux, uy] = qRotateVec(q, cl, 0, -sl)
  const [vx, vy] = qRotateVec(q, -sl * sp, cp, -cl * sp)

  const visible = nz > 0.02
  const opacity = nz >= 0.16 ? 1 : Math.max(0, (nz - 0.02) / 0.14)

  return {
    x: CX + nx * SPHERE_R,
    y: CY + ny * SPHERE_R,
    z: nz,
    ux,
    uy,
    vx,
    vy,
    opacity,
    visible,
  }
}

const POKE_EXPRESSIONS: Expression[] = ['happy', 'wink', 'sparkle', 'curious', 'proud', 'surprised']
const MOOD_HINT: Record<Expression, string> = {
  neutral: '正视待命 · 拖动可 360° 旋转 · Tab 补全',
  curious: '好奇观察中 · 点我切换建议问题',
  happy: '搞定啦！按 Tab 继续追问',
  wink: '随时听候差遣 · 按 Tab 快速补全',
  sparkle: '灵感来了！点我换个思路',
  thinking: '正在推演与调用工具…',
  surprised: '注意！等待你确认高危操作',
  dizzy: '哎呀转晕了… 歇一秒',
  sleepy: 'zzZ… 动一下鼠标或打字唤醒我',
  proud: '任务完成得很漂亮！',
  error: '遇到了一点报错，点我重新排查',
}

/**
 * Pure-white true-3D quaternion Gork-style companion head:
 * - Symmetrical straight-facing rest pose with natural capsule eye proportions
 * - Exact 3D tangent-plane SVG affine projection (zero weird skew or corner-squashing)
 * - Full 360° spherical trackball drag rotation + all-direction gaze tracking + 11 expressions
 */
const MOOD_HINT_EN: Record<Expression, string> = {
  neutral: 'Ready · Drag to orbit 360° · Tab to complete',
  curious: 'Observing · Click to cycle suggestions',
  happy: 'Done! Press Tab for a follow-up',
  wink: 'Ready to help · Press Tab to autocomplete',
  sparkle: 'Fresh idea · Click for another prompt',
  thinking: 'Thinking and running tools…',
  surprised: 'Heads up! Awaiting your confirmation',
  dizzy: 'Whoa, dizzy… give me a second',
  sleepy: 'zzZ… Move mouse or type to wake me',
  proud: 'All done cleanly!',
  error: 'Hit an error — click to troubleshoot',
}

export function GorkOrb({ mood, reducedMotion = false, locale, statusText, onPoke }: GorkOrbProps) {
  const svgId = useId().replace(/[^a-zA-Z0-9_-]/g,'')
  const [hidden,setHidden]=useState(()=>document.hidden)
  useEffect(()=>{
    const onVisibility=()=>setHidden(document.hidden)
    document.addEventListener('visibilitychange',onVisibility)
    return ()=>document.removeEventListener('visibilitychange',onVisibility)
  },[])
  const btnRef = useRef<HTMLButtonElement>(null)
  const [frame, setFrame] = useState<{ q: Quat; spinPhase: number }>({ q: Q_IDENTITY, spinPhase: 0 })
  const [blink, setBlink] = useState(false)
  const [overrideExpr, setOverrideExpr] = useState<Expression | null>(null)
  const [sleepy, setSleepy] = useState(false)
  const [poked, setPoked] = useState(false)

  const gazeRef = useRef({ gx: 0, gy: 0 })
  const qCurRef = useRef<Quat>(Q_IDENTITY)
  const angVelRef = useRef({ vx: 0, vy: 0 })
  const dragRef = useRef<{ active: boolean; moved: boolean; lastX: number; lastY: number }>({
    active: false, moved: false, lastX: 0, lastY: 0,
  })
  const lastActivityRef = useRef(Date.now())
  const pokeTimesRef = useRef<number[]>([])
  const pokeIndexRef = useRef(0)
  const overrideTimerRef = useRef<number>(0)
  const pokeAnimRef = useRef<number>(0)
  const orbitAccumRef = useRef({ lastAngle: 0, accum: 0, hasAngle: false })

  const triggerOverride = (expr: Expression, ms = 1450) => {
    setOverrideExpr(expr)
    window.clearTimeout(overrideTimerRef.current)
    overrideTimerRef.current = window.setTimeout(() => setOverrideExpr(null), ms)
  }

  useEffect(() => {
    if (hidden) {
      dragRef.current.active=false
      angVelRef.current={vx:0,vy:0}
      return
    }
    if (reducedMotion) {
      qCurRef.current = Q_IDENTITY
      setFrame({ q: Q_IDENTITY, spinPhase: 0 })
      return
    }

    let raf=0, nap=0, thinkTimer=0
    const started=performance.now()
    const wake=()=>{
      if (raf || thinkTimer || document.hidden) return
      raf=requestAnimationFrame(tick)
    }
    const scheduleNap=()=>{
      window.clearTimeout(nap)
      if (mood!=='idle' || sleepy) return
      nap=window.setTimeout(()=>{
        if (!dragRef.current.active) setSleepy(true)
      }, Math.max(0,28000-(Date.now()-lastActivityRef.current)))
    }
    const onMove = (e: PointerEvent) => {
      if (document.hidden) return
      wake()
      lastActivityRef.current = Date.now()
      setSleepy(false)
      scheduleNap()

      if (dragRef.current.active) {
        const dx = e.clientX - dragRef.current.lastX
        const dy = e.clientY - dragRef.current.lastY
        if (Math.abs(dx) + Math.abs(dy) > 2) dragRef.current.moved = true
        dragRef.current.lastX = e.clientX
        dragRef.current.lastY = e.clientY

        const step = Math.hypot(dx, dy)
        if (step > 0.1) {
          // Virtual trackball rotation in any 360° direction
          const dq = qAxisAngle(-dy / step, dx / step, 0, step * 0.045)
          qCurRef.current = qNorm(qMul(dq, qCurRef.current))
          angVelRef.current = { vx: dx * 0.022, vy: dy * 0.022 }
          if (step > 20) triggerOverride('dizzy', 1500)
        }
        return
      }

      const el = btnRef.current
      if (!el) return
      const r = el.getBoundingClientRect()
      const cx = r.left + r.width * 0.5
      const cy = r.top + r.height * 0.5
      const dx = e.clientX - cx
      const dy = e.clientY - cy
      const dist = Math.hypot(dx, dy)

      // Deadzone directly over/near the orb: looks straight at the user
      if (dist < 18) {
        gazeRef.current = { gx: 0, gy: 0 }
        return
      }

      // Detect rapid 360° circling around the orb -> playful dizzy reaction
      if (dist < 210) {
        const ang = Math.atan2(dy, dx)
        if (orbitAccumRef.current.hasAngle) {
          let delta = ang - orbitAccumRef.current.lastAngle
          if (delta > Math.PI) delta -= Math.PI * 2
          if (delta < -Math.PI) delta += Math.PI * 2
          orbitAccumRef.current.accum = orbitAccumRef.current.accum * 0.94 + delta
          if (Math.abs(orbitAccumRef.current.accum) > Math.PI * 3.2) {
            orbitAccumRef.current.accum = 0
            triggerOverride('dizzy', 1750)
          }
        }
        orbitAccumRef.current.lastAngle = ang
        orbitAccumRef.current.hasAngle = true
      }

      // Smooth polar ease-out curve tuned for top-right panel placement so up/right look responds freely
      const norm = Math.min(1, (dist - 18) / 145)
      const strength = 1 - Math.pow(1 - norm, 1.55)
      const angle = MAX_GAZE_RAD * strength
      gazeRef.current = {
        gx: (dx / dist) * angle,
        gy: (dy / dist) * angle,
      }
    }

    const onUp = () => {
      if (!dragRef.current.active) return
      dragRef.current.active = false
      scheduleNap()
      wake()
    }

    const onLeave = () => {
      wake()
      gazeRef.current = { gx: 0, gy: 0 }
    }

    window.addEventListener('pointermove', onMove, { passive: true })
    window.addEventListener('pointerup', onUp)
    window.addEventListener('pointerleave', onLeave)

    const tick = (now: number) => {
      raf=0
      if(document.hidden)return
      let moving=false
      if (!dragRef.current.active) {
        const velMag = Math.hypot(angVelRef.current.vx, angVelRef.current.vy)
        if (velMag > 0.008) {
          moving=true
          // Smooth inertial 360° glide after drag/spin release
          const { vx, vy } = angVelRef.current
          const dq = qAxisAngle(-vy / velMag, vx / velMag, 0, velMag)
          qCurRef.current = qNorm(qMul(dq, qCurRef.current))
          angVelRef.current.vx *= 0.92
          angVelRef.current.vy *= 0.92
        } else {
          let gx = gazeRef.current.gx
          let gy = gazeRef.current.gy
          let roll = 0

          if (overrideExpr === 'curious') {
            gx *= 0.4
            gy *= 0.4
            roll = 0.19
          } else if (overrideExpr === 'dizzy') {
            gx = Math.cos(now * 0.009) * 0.22
            gy = Math.sin(now * 0.009) * 0.16
            roll = Math.sin(now * 0.015) * 0.18
          } else if (overrideExpr === 'happy' || overrideExpr === 'wink' || overrideExpr === 'sparkle' || overrideExpr === 'proud') {
            gx *= 0.25
            gy = -0.05 + gy * 0.2
          } else if (mood === 'thinking') {
            // Calm, graceful orbital scan
            gx = Math.sin(now * 0.0022) * 0.44
            gy = Math.cos(now * 0.0017) * 0.18 - 0.12
          } else if (mood === 'typing') {
            gx *= 0.3
            gy = 0.34
          } else if (mood === 'awaiting') {
            gx *= 0.2
            gy = 0
          } else if (mood === 'happy') {
            gx = 0
            gy = -0.05
          } else if (mood === 'error' && now-started<1100) {
            gx = Math.sin(now * 0.022) * 0.2
            gy = 0.08
            roll = Math.sin(now * 0.022) * 0.1
          } else if (sleepy) {
            gx = 0
            gy = 0.26
          }

          const qTarget = qFromGaze(gx, gy, roll)
          const q=qCurRef.current
          const dot=Math.abs(q.reduce((sum,n,i)=>sum+n*qTarget[i],0))
          moving=dot<0.9999999 || overrideExpr==='dizzy' || mood==='thinking' || (mood==='error' && now-started<1100)
          qCurRef.current = moving ? qSlerp(q, qTarget, 0.15) : qTarget
        }
      }

      const [w, x, y, z] = qCurRef.current
      setFrame({
        q: [
          Math.round(w * 10000) / 10000,
          Math.round(x * 10000) / 10000,
          Math.round(y * 10000) / 10000,
          Math.round(z * 10000) / 10000,
        ],
        spinPhase: overrideExpr==='dizzy'?now * 0.006:0,
      })
      if (moving) {
        const thinkingOnly = mood === 'thinking' && !overrideExpr && !dragRef.current.active
          && Math.hypot(angVelRef.current.vx, angVelRef.current.vy) <= 0.008
        if (thinkingOnly) thinkTimer = window.setTimeout(() => { thinkTimer = 0; wake() }, 50)
        else wake()
      }
    }
    scheduleNap()
    wake()

    return () => {
      cancelAnimationFrame(raf)
      window.clearTimeout(nap)
      window.clearTimeout(thinkTimer)
      window.removeEventListener('pointermove', onMove)
      window.removeEventListener('pointerup', onUp)
      window.removeEventListener('pointerleave', onLeave)
    }
  }, [mood, reducedMotion, sleepy, overrideExpr, hidden])

  // Natural blinking (single and occasional quick double blink)
  useEffect(() => {
    if (hidden || reducedMotion || mood === 'happy' || mood === 'error' || sleepy) return
    let t1 = 0, t2 = 0, t3 = 0, t4 = 0
    const schedule = () => {
      t1 = window.setTimeout(() => {
        setBlink(true)
        t2 = window.setTimeout(() => {
          setBlink(false)
          if (Math.random() < 0.22) {
            t3 = window.setTimeout(() => {
              setBlink(true)
              t4 = window.setTimeout(() => { setBlink(false); schedule() }, 105)
            }, 120)
          } else {
            schedule()
          }
        }, 115)
      }, 2400 + Math.random() * 3400)
    }
    schedule()
    return () => {
      setBlink(false)
      window.clearTimeout(t1); window.clearTimeout(t2)
      window.clearTimeout(t3); window.clearTimeout(t4)
    }
  }, [mood, reducedMotion, sleepy, hidden])

  useEffect(() => () => {
    window.clearTimeout(overrideTimerRef.current)
    window.clearTimeout(pokeAnimRef.current)
  }, [])

  const expr: Expression = overrideExpr
    ?? (mood === 'thinking' ? 'thinking'
      : mood === 'awaiting' ? 'surprised'
      : mood === 'happy' ? 'happy'
      : mood === 'error' ? 'error'
      : sleepy ? 'sleepy'
      : mood === 'typing' ? 'curious'
      : 'neutral')

  const handlePointerDown = (e: React.PointerEvent<HTMLButtonElement>) => {
    lastActivityRef.current = Date.now()
    setSleepy(false)
    dragRef.current = { active: true, moved: false, lastX: e.clientX, lastY: e.clientY }
    angVelRef.current = { vx: 0, vy: 0 }
  }

  const handleClick = () => {
    if (dragRef.current.moved) {
      dragRef.current.moved = false
      return
    }
    const now = Date.now()
    pokeTimesRef.current = [...pokeTimesRef.current.filter(ts => now - ts < 1600), now]
    setPoked(true)
    window.clearTimeout(pokeAnimRef.current)
    pokeAnimRef.current = window.setTimeout(() => setPoked(false), 460)

    if (pokeTimesRef.current.length >= 4) {
      pokeTimesRef.current = []
      // Playful 360° horizontal spin + dizzy eyes
      angVelRef.current = { vx: 0.44, vy: 0.04 }
      triggerOverride('dizzy', 1750)
    } else {
      const next = POKE_EXPRESSIONS[pokeIndexRef.current++ % POKE_EXPRESSIONS.length]
      gazeRef.current = { gx: 0, gy: 0 }
      triggerOverride(next, 1500)
    }
    onPoke?.()
  }

  const leftEye = projectEye(-EYE_HALF_YAW, EYE_BASE_PITCH, frame.q)
  const rightEye = projectEye(EYE_HALF_YAW, EYE_BASE_PITCH, frame.q)

  // Subtle sphere lighting response based on face-forward normal
  const [fx, fy] = qRotateVec(frame.q, 0, 0, 1)
  const lightCx = (37 - fx * 11).toFixed(1) + '%'
  const lightCy = (27 - fy * 9).toFixed(1) + '%'

  const renderEye = (eye: EyeProj, side: 'left' | 'right') => {
    if (!eye.visible) return null
    const blinkScale = blink ? 0.1 : 1
    // Exact 3D tangent-plane transform: maps local 2D eye space directly onto the rotated sphere surface
    const matrix = `matrix(${eye.ux.toFixed(4)} ${eye.uy.toFixed(4)} ${eye.vx.toFixed(4)} ${eye.vy.toFixed(4)} ${eye.x.toFixed(2)} ${eye.y.toFixed(2)})`

    if (expr === 'happy') {
      return (
        <g transform={matrix} opacity={eye.opacity}>
          <path d="M -4.6 1.8 Q 0 -4.8 4.6 1.8" fill="none" stroke="#15181e" strokeWidth="3.2" strokeLinecap="round" />
        </g>
      )
    }
    if (expr === 'wink' && side === 'right') {
      return (
        <g transform={matrix} opacity={eye.opacity}>
          <path d="M -4.6 1.1 Q 0 -4.0 4.6 1.1" fill="none" stroke="#15181e" strokeWidth="3.1" strokeLinecap="round" />
        </g>
      )
    }
    if (expr === 'sparkle') {
      return (
        <g transform={matrix} opacity={eye.opacity}>
          <g transform={`scale(1 ${blinkScale})`}>
            <path
              d="M 0 -6.4 Q 1.1 -1.1 5.4 0 Q 1.1 1.1 0 6.4 Q -1.1 1.1 -5.4 0 Q -1.1 -1.1 0 -6.4 Z"
              fill="#15181e"
            />
          </g>
        </g>
      )
    }
    if (expr === 'error') {
      return (
        <g transform={matrix} opacity={eye.opacity}>
          {side === 'left'
            ? <path d="M -3.8 -3.4 L 3.0 0 L -3.8 3.4" fill="none" stroke="#15181e" strokeWidth="2.9" strokeLinecap="round" strokeLinejoin="round" />
            : <path d="M 3.8 -3.4 L -3.0 0 L 3.8 3.4" fill="none" stroke="#15181e" strokeWidth="2.9" strokeLinecap="round" strokeLinejoin="round" />}
        </g>
      )
    }
    if (expr === 'dizzy') {
      const spin = (side === 'left' ? 1 : -1) * (frame.spinPhase * 95)
      return (
        <g transform={matrix} opacity={eye.opacity}>
          <g transform={`rotate(${spin.toFixed(1)})`}>
            <circle cx="0" cy="0" r="4.5" fill="none" stroke="#15181e" strokeWidth="2.4" strokeDasharray="7.5 4.2" strokeLinecap="round" />
            <circle cx="0" cy="0" r="1.5" fill="#15181e" />
          </g>
        </g>
      )
    }
    if (expr === 'sleepy') {
      return (
        <g transform={matrix} opacity={eye.opacity}>
          <path d="M -4.6 -0.2 Q 0 3.0 4.6 -0.2" fill="none" stroke="#15181e" strokeWidth="2.9" strokeLinecap="round" />
        </g>
      )
    }
    if (expr === 'surprised') {
      return (
        <g transform={matrix} opacity={eye.opacity}>
          <g transform={`scale(1 ${blinkScale})`}>
            <ellipse cx="0" cy="0" rx="4.7" ry="6.8" fill="#15181e" />
            <circle cx="-1.5" cy="-2.4" r="1.5" fill="#ffffff" opacity="0.92" />
          </g>
        </g>
      )
    }
    if (expr === 'proud') {
      return (
        <g transform={matrix} opacity={eye.opacity}>
          <g transform={`scale(1 ${blinkScale})`}>
            <path d="M -4.5 -1.4 L 4.5 -1.4 A 4.5 4.6 0 0 1 -4.5 -1.4 Z" fill="#15181e" />
          </g>
        </g>
      )
    }
    if (expr === 'thinking') {
      return (
        <g transform={matrix} opacity={eye.opacity}>
          <g transform={`scale(1 ${blinkScale})`}>
            <rect x="-3.8" y="-5.5" width="7.6" height="11.0" rx="3.8" fill="#15181e" />
          </g>
        </g>
      )
    }

    // neutral, wink (left eye), and curious (subtle playful asymmetry)
    const w = expr === 'curious' ? (side === 'left' ? 8.2 : 7.0) : 7.8
    const h = expr === 'curious' ? (side === 'left' ? 16.0 : 11.6) : 15.2
    return (
      <g transform={matrix} opacity={eye.opacity}>
        <g transform={`scale(1 ${blinkScale})`}>
          <rect x={-w * 0.5} y={-h * 0.5} width={w} height={h} rx={w * 0.5} fill="#15181e" />
        </g>
      </g>
    )
  }

  return (
    <div className={`gork-banner gork-${mood}${poked ? ' poked' : ''}`}>
      <button
        ref={btnRef}
        type="button"
        className="gork-orb-btn"
        aria-label={uiText('ai.astraAiAvatarClickToChangeExpression')}
        title={uiText('ai.followsYourPointerClickToChangeExpression')}
        onPointerDown={handlePointerDown}
        onClick={handleClick}
      >
        <svg viewBox="0 0 64 64" className="gork-orb-svg" aria-hidden="true">
          <defs>
            <radialGradient id={svgId+'gorkWhiteSphere'} cx={lightCx} cy={lightCy} r="78%">
              <stop offset="0%" stopColor="#ffffff" />
              <stop offset="52%" stopColor="#fafcff" />
              <stop offset="82%" stopColor="#e8eef7" />
              <stop offset="100%" stopColor="#cfd9e8" />
            </radialGradient>
            <radialGradient id={svgId+'gorkSpecular'} cx="35%" cy="24%" r="36%">
              <stop offset="0%" stopColor="#ffffff" stopOpacity="0.96" />
              <stop offset="100%" stopColor="#ffffff" stopOpacity="0" />
            </radialGradient>
            <clipPath id={svgId+'gorkSphereClip'}>
              <circle cx={CX} cy={CY} r="24.6" />
            </clipPath>
          </defs>

          {mood === 'thinking' && (
            <circle cx={CX} cy={CY} r="29.6" fill="none" stroke="var(--ui-accent)" strokeWidth="1.6" strokeDasharray="16 12" className="gork-ring spin" />
          )}
          {mood === 'awaiting' && (
            <circle cx={CX} cy={CY} r="29.6" fill="none" stroke="var(--warn)" strokeWidth="1.8" className="gork-ring pulse" />
          )}

          {/* Pure porcelain-white 3D sphere */}
          <circle cx={CX} cy={CY} r="25" fill={'url(#'+svgId+'gorkWhiteSphere)'} stroke="rgba(148,163,184,0.34)" strokeWidth="0.85" />
          <ellipse
            cx={25.5 - fx * 3.5}
            cy={20.5 - fy * 2.5}
            rx="10.5"
            ry="6.4"
            transform="rotate(-22 25.5 20.5)"
            fill={'url(#'+svgId+'gorkSpecular)'}
          />

          {/* Eyes projected onto the exact 3D tangent plane of the sphere */}
          <g clipPath={'url(#'+svgId+'gorkSphereClip)'}>
            {renderEye(leftEye, 'left')}
            {renderEye(rightEye, 'right')}
          </g>
        </svg>
      </button>
      <div className="gork-meta">
        <strong>Astra Copilot</strong>
        <span>{statusText || (locale === 'en-US' ? MOOD_HINT_EN[expr] : MOOD_HINT[expr])}</span>
      </div>
    </div>
  )
}
