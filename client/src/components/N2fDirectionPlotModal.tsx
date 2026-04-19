import { useEffect, useMemo, useRef, useState } from 'react'
import Draggable from 'react-draggable'
import * as THREE from 'three'
import { OrbitControls } from 'three/examples/jsm/Addons.js'
import { buildUrl } from '@/lib/utils'
import { CloseIcon } from './icons'

interface N2fDirectionPlotModalProps {
  hidden: () => void
  name: string
  dirname: string
  freqIndex: number
}

type ParsedN2fAp = {
  frequency: number
  thetaValues: number[]
  phiValues: number[]
  // flattened by thetaIndex * phiN + phiIndex
  gainDb: Float32Array
  gainColorT: Float32Array // 0..1 mapped by dB range for color/shape
}

function roundKey(v: number) {
  // 减少浮点角度 key 误差
  return Math.round(v * 1e6) / 1e6
}

function parseN2fApText(text: string): ParsedN2fAp {
  const lines = text
    .trim()
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter((l) => l.length > 0)

  if (lines.length < 4) {
    throw new Error('ap 文件格式不正确（行数不足）')
  }

  const frequency = Number(lines[0].split(/\s+/)[0])
  const thetaTotal = parseInt(lines[1].split(/\s+/)[0], 10)
  const phiTotal = parseInt(lines[2].split(/\s+/)[0], 10)
  if (Number.isNaN(frequency) || Number.isNaN(thetaTotal) || Number.isNaN(phiTotal)) {
    throw new Error('ap 文件表头解析失败')
  }

  // theta -> (phi -> complex)
  const thetaToPhiToComplex = new Map<number, Map<number, { re: number; im: number }>>()

  for (let i = 3; i < lines.length; i++) {
    const parts = lines[i].split(/\s+/).filter(Boolean)
    if (parts.length < 4) continue

    const thetaDeg = roundKey(Number(parts[0]))
    const phiDegRaw = Number(parts[1])
    const isPhi360 = Math.abs(phiDegRaw - 360) < 1e-6

    // 避免同一 theta 下 phi=360 与 phi=0 重复记录
    let phiDeg = isPhi360 ? 0 : Number(parts[1])
    phiDeg = roundKey(phiDeg)

    const re = Number(parts[2])
    const im = Number(parts[3])
    if (Number.isNaN(thetaDeg) || Number.isNaN(phiDeg) || Number.isNaN(re) || Number.isNaN(im)) continue

    if (!thetaToPhiToComplex.has(thetaDeg)) {
      thetaToPhiToComplex.set(thetaDeg, new Map())
    }
    const phiMap = thetaToPhiToComplex.get(thetaDeg)!

    if (isPhi360) {
      if (phiMap.has(0)) {
        continue
      }
    }
    phiMap.set(phiDeg, { re, im })
  }

  const thetaValues = Array.from(thetaToPhiToComplex.keys()).sort((a, b) => a - b)
  const phiSet = new Set<number>()
  for (const phiMap of thetaToPhiToComplex.values()) {
    for (const phi of phiMap.keys()) phiSet.add(phi)
  }
  const phiValues = Array.from(phiSet).sort((a, b) => a - b)

  if (thetaValues.length === 0 || phiValues.length === 0) {
    throw new Error('ap 文件中没有解析到有效 theta/phi 数据')
  }

  void thetaTotal
  void phiTotal

  const thetaN = thetaValues.length
  const phiN = phiValues.length
  const totalPoints = thetaN * phiN

  // gainDb = 10*log10( power / maxPower )
  let maxPower = 0
  const power = new Float32Array(totalPoints)

  for (let i = 0; i < thetaN; i++) {
    const thetaDeg = thetaValues[i]
    const phiMap = thetaToPhiToComplex.get(thetaDeg)
    if (!phiMap) continue

    for (let j = 0; j < phiN; j++) {
      const phiDeg = phiValues[j]
      const c = phiMap.get(phiDeg)
      const p = c ? c.re * c.re + c.im * c.im : 0
      power[i * phiN + j] = p
      if (p > maxPower) maxPower = p
    }
  }

  const eps = 1e-12
  const gainDb = new Float32Array(totalPoints)
  let minGainDb = Infinity

  for (let k = 0; k < totalPoints; k++) {
    const normPower = power[k] / (maxPower + eps)
    const db = 10 * Math.log10(normPower + eps)
    gainDb[k] = db
    if (db < minGainDb) minGainDb = db
  }

  const dbMax = 0
  const dbMin = -70
  const gainColorT = new Float32Array(totalPoints)

  const denom = Math.max(1e-6, dbMax - dbMin)
  for (let k = 0; k < totalPoints; k++) {
    const t = (gainDb[k] - dbMin) / denom
    gainColorT[k] = THREE.MathUtils.clamp(t, 0, 1)
  }

  return {
    frequency,
    thetaValues,
    phiValues,
    gainDb,
    gainColorT,
  }
}

function makeTextSprite(text: string, color: string) {
  const canvas = document.createElement('canvas')
  const ctx = canvas.getContext('2d')!
  canvas.width = 256
  canvas.height = 128

  ctx.clearRect(0, 0, canvas.width, canvas.height)

  ctx.fillStyle = color
  ctx.font = 'bold 64px Arial'
  ctx.textAlign = 'center'
  ctx.textBaseline = 'middle'
  ctx.fillText(text, canvas.width / 2, canvas.height / 2)

  const texture = new THREE.CanvasTexture(canvas)
  texture.colorSpace = THREE.SRGBColorSpace
  const material = new THREE.SpriteMaterial({ map: texture, transparent: true })
  const sprite = new THREE.Sprite(material)
  sprite.scale.set(0.6, 0.3, 1)
  return sprite
}

function dbColormapTToColor(t: number): THREE.Color {
  const x = THREE.MathUtils.clamp(t, 0, 1)
  const stops: Array<{ p: number; c: number }> = [
    { p: 0, c: 0x2038ff },
    { p: 0.2, c: 0x00baff },
    { p: 0.4, c: 0x00d85a },
    { p: 0.6, c: 0xffef00 },
    { p: 0.8, c: 0xff8a00 },
    { p: 1, c: 0xff2200 },
  ]
  for (let i = 0; i < stops.length - 1; i++) {
    const a = stops[i]
    const b = stops[i + 1]
    if (x <= b.p) {
      const u = (x - a.p) / Math.max(1e-6, b.p - a.p)
      return new THREE.Color(a.c).lerp(new THREE.Color(b.c), u)
    }
  }
  return new THREE.Color(stops[stops.length - 1].c)
}

const MODAL_W_SMALL = 760
const MODAL_H_SMALL = 520

export function N2fDirectionPlotModal({ hidden, name, dirname, freqIndex }: N2fDirectionPlotModalProps) {
  const containerRef = useRef<HTMLDivElement>(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [apText, setApText] = useState<string | null>(null)
  const [dbRange, setDbRange] = useState<{ dbMin: number; dbMax: number } | null>(null)

  const initialDragPosition = useMemo(() => {
    if (typeof window === 'undefined') return { x: 0, y: 0 }
    return {
      x: Math.max(12, (window.innerWidth - MODAL_W_SMALL) / 2),
      y: Math.max(12, (window.innerHeight - MODAL_H_SMALL) / 2),
    }
  }, [])

  useEffect(() => {
    setLoading(true)
    setError(null)
    setApText(null)

    const queryUrl = buildUrl({
      url: 'http://localhost:3000/read-n2f-ap',
      params: { name, dirname, freqIndex: String(freqIndex) },
    })
    fetch(queryUrl)
      .then(async (res) => {
        if (!res.ok) {
          throw new Error((await res.text()) || `HTTP ${res.status}`)
        }
        return res.text()
      })
      .then((text) => setApText(text))
      .catch((e: any) => setError(e?.message || '读取 n2f .ap 失败'))
      .finally(() => setLoading(false))
  }, [name, dirname, freqIndex])

  const canvasKey = useMemo(() => `${name}_${dirname}_${freqIndex}`, [name, dirname, freqIndex])

  useEffect(() => {
    if (!containerRef.current) return
    const host = containerRef.current
    if (!apText) return

    let disposed = false
    const scene = new THREE.Scene()
    scene.background = new THREE.Color(0xf8f8f8)
    const root = new THREE.Group()
    scene.add(root)

    const camera = new THREE.PerspectiveCamera(45, 1, 1e-4, 1000)
    camera.position.set(2.2, 2.2, 2.2)
    camera.lookAt(0, 0, 0)

    const renderer = new THREE.WebGLRenderer({ antialias: true })
    renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2))
    renderer.toneMapping = THREE.ACESFilmicToneMapping
    renderer.toneMappingExposure = 1.34
    host.innerHTML = ''
    host.appendChild(renderer.domElement)

    const controls = new OrbitControls(camera, renderer.domElement)
    controls.enablePan = false
    controls.enableDamping = true
    controls.dampingFactor = 0.08

    const parsed = parseN2fApText(apText)
    // parseN2fApText 已固定 dbMin/dbMax
    setDbRange({ dbMin: -70, dbMax: 0 })

    const thetaN = parsed.thetaValues.length
    const phiN = parsed.phiValues.length
    const totalPoints = thetaN * phiN

    // 构建网格三角面
    const positions = new Float32Array(totalPoints * 3)
    const colors = new Float32Array(totalPoints * 3)

    // r 的映射范围（让模型看起来“充满视野”，但保持角度形状）
    const radiusMin = 0.05
    const radiusMax = 1.0

    // 计算 mesh 的轴长度
    let localMaxR = 0

    // dbMin/dbMax：由 gainColorT 映射已经固定（0..1），这里用同一范围做 radius
    for (let i = 0; i < thetaN; i++) {
      const thetaDeg = parsed.thetaValues[i]
      const thetaRad = THREE.MathUtils.degToRad(thetaDeg)
      const sinTheta = Math.sin(thetaRad)
      const cosTheta = Math.cos(thetaRad)

      for (let j = 0; j < phiN; j++) {
        const k = i * phiN + j
        const phiDeg = parsed.phiValues[j]
        const phiRad = THREE.MathUtils.degToRad(phiDeg)

        // 通过 gainColorT(0..1) 控制半径和颜色
        const t = parsed.gainColorT[k]
        const radius = radiusMin + Math.pow(t, 0.65) * (radiusMax - radiusMin)
        localMaxR = Math.max(localMaxR, radius)

        const x = radius * sinTheta * Math.cos(phiRad)
        const y = radius * sinTheta * Math.sin(phiRad)
        const z = radius * cosTheta

        const idx3 = k * 3
        positions[idx3 + 0] = x
        positions[idx3 + 1] = y
        positions[idx3 + 2] = z

        const c = dbColormapTToColor(t)
        colors[idx3 + 0] = c.r
        colors[idx3 + 1] = c.g
        colors[idx3 + 2] = c.b
      }
    }

    const geometry = new THREE.BufferGeometry()
    geometry.setAttribute('position', new THREE.BufferAttribute(positions, 3))
    geometry.setAttribute('color', new THREE.BufferAttribute(colors, 3))

    const indices: number[] = []
    for (let i = 0; i < thetaN - 1; i++) {
      for (let j = 0; j < phiN; j++) {
        const jNext = (j + 1) % phiN
        const a = i * phiN + j
        const b = (i + 1) * phiN + j
        const c = i * phiN + jNext
        const d = (i + 1) * phiN + jNext

        indices.push(a, b, c)
        indices.push(c, b, d)
      }
    }
    geometry.setIndex(indices)
    geometry.computeVertexNormals()
    geometry.computeBoundingBox()

    const mesh = new THREE.Mesh(
      geometry,
      new THREE.MeshStandardMaterial({
        vertexColors: true,
        side: THREE.DoubleSide,
        roughness: 0.9,
        metalness: 0.0,
        flatShading: false,
      }),
    )
    root.add(mesh)

    // 坐标轴（并配标签）
    const axesLen = Math.max(0.8, localMaxR * 1.25)
    const axes = new THREE.AxesHelper(axesLen)
    root.add(axes)
    const xLabel = makeTextSprite('X', '#ff0000')
    xLabel.position.set(axesLen * 1.05, 0, 0)
    root.add(xLabel)

    const yLabel = makeTextSprite('Y', '#00aa00')
    yLabel.position.set(0, axesLen * 1.05, 0)
    root.add(yLabel)

    const zLabel = makeTextSprite('Z', '#0033ff')
    zLabel.position.set(0, 0, axesLen * 1.05)
    root.add(zLabel)

    // 关键：不改几何本身，直接把“模型 + 坐标轴 + 标签”作为整体搬到世界原点
    const meshCenterRaw = new THREE.Box3().setFromObject(mesh).getCenter(new THREE.Vector3())
    root.position.set(-meshCenterRaw.x, -meshCenterRaw.y, -meshCenterRaw.z)
    root.updateMatrixWorld(true)

    // 灯光
    const ambient = new THREE.AmbientLight(0xffffff, 1.12)
    scene.add(ambient)
    const hemiLight = new THREE.HemisphereLight(0xfafcff, 0xdfe6f2, 0.7)
    hemiLight.position.set(0, 2, 0)
    scene.add(hemiLight)
    const dirLightA = new THREE.DirectionalLight(0xffffff, 0.62)
    dirLightA.position.set(3, 3, 3)
    scene.add(dirLightA)
    const dirLightB = new THREE.DirectionalLight(0xffffff, 0.34)
    dirLightB.position.set(-3, 1.8, -2.5)
    scene.add(dirLightB)

    const fitCameraToScene = () => {
      const box = new THREE.Box3().setFromObject(root)
      if (box.isEmpty()) return
      const size = box.getSize(new THREE.Vector3())
      const maxDim = Math.max(size.x, size.y, size.z, 1e-6)
      const dist = maxDim * 1.5
      controls.target.set(0, 0, 0)
      // 正视角初始化
      camera.position.set(0, 0, dist)
      camera.lookAt(0, 0, 0)
      camera.near = Math.max(maxDim / 2000, 1e-5)
      camera.far = maxDim * 400
      camera.updateProjectionMatrix()
      controls.update()
    }

    const resize = () => {
      if (!containerRef.current) return
      const w = containerRef.current.clientWidth
      const h = containerRef.current.clientHeight
      if (w <= 0 || h <= 0) return
      camera.aspect = w / h
      camera.updateProjectionMatrix()
      renderer.setSize(w, h)
    }
    resize()
    fitCameraToScene()

    let ro: ResizeObserver | null = null
    if (typeof ResizeObserver !== 'undefined' && containerRef.current) {
      ro = new ResizeObserver(() => {
        resize()
      })
      ro.observe(containerRef.current)
    }
    requestAnimationFrame(() => {
      resize()
      fitCameraToScene()
    })

    let rafId = 0
    const animate = () => {
      if (disposed) return
      rafId = requestAnimationFrame(animate)
      controls.update()
      renderer.render(scene, camera)
    }
    animate()

    const onResize = () => resize()
    window.addEventListener('resize', onResize)

    return () => {
      disposed = true
      cancelAnimationFrame(rafId)
      window.removeEventListener('resize', onResize)
      ro?.disconnect()
      try {
        controls.dispose()
      } catch {
        // ignore
      }
      geometry.dispose()
      ;(mesh.material as THREE.Material).dispose()
      renderer.dispose()
    }
  }, [apText, canvasKey])

  const legendGradient =
    'linear-gradient(to bottom, #ff2200 0%, #ff8a00 20%, #ffef00 40%, #00d85a 60%, #00baff 80%, #2038ff 100%)'

  const tickValues = useMemo(() => {
    if (!dbRange) return []
    const out: number[] = []
    for (let v = dbRange.dbMax; v >= dbRange.dbMin; v -= 10) {
      out.push(v)
    }
    return out
  }, [dbRange])

  if (loading) {
    return (
      <div className="fixed inset-0 z-[100] flex items-center justify-center bg-black/30 p-4">
        <div className="rounded-md bg-sidebar p-4 shadow-lg">
          <div className="p-2 text-sm">加载方向图中...</div>
        </div>
      </div>
    )
  }

  if (error) {
    return (
      <div className="fixed inset-0 z-[100] flex items-center justify-center bg-black/30 p-4">
        <div className="relative max-w-lg rounded-md bg-sidebar p-4 shadow-lg">
          <button
            type="button"
            className="absolute right-2 top-2 rounded-full border border-border bg-background p-2 shadow hover:bg-muted"
            onClick={hidden}
            aria-label="关闭"
          >
            <CloseIcon className="h-4 w-4" />
          </button>
          <div className="pr-10 pt-1 text-sm text-red-600">错误: {error}</div>
        </div>
      </div>
    )
  }

  return (
    <div
      className="fixed inset-0 z-[100] bg-black/30 p-4"
      role="presentation"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) hidden()
      }}
    >
      <Draggable
        defaultPosition={initialDragPosition}
        handle=".n2f-direction-plot__drag-handle"
        cancel=".n2f-direction-plot__close, canvas, button"
      >
        <div
          className="relative flex flex-col overflow-hidden rounded-lg border border-border bg-sidebar shadow-xl"
          style={{ width: MODAL_W_SMALL, height: MODAL_H_SMALL }}
        >
          <div className="n2f-direction-plot__drag-handle absolute inset-x-0 top-0 z-20 h-10 cursor-grab bg-transparent" />
          <button
            type="button"
            className="n2f-direction-plot__close absolute right-2 top-2 z-40 cursor-pointer rounded-full border border-border bg-background p-1.5 text-foreground shadow-sm hover:bg-muted"
            aria-label="关闭"
            onMouseDown={(e) => e.stopPropagation()}
            onClick={(e) => {
              e.stopPropagation()
              hidden()
            }}
          >
            <CloseIcon className="h-5 w-5" />
          </button>

          <div className="relative min-h-0 flex-1">
            <div ref={containerRef} className="absolute inset-0" />

            {dbRange && (
              <div className="pointer-events-none absolute right-3 top-14 z-30 flex flex-row items-end gap-1.5 rounded border border-border bg-white/95 px-2 py-1.5 shadow-sm">
                <div
                  className="flex flex-col justify-between text-[10px] tabular-nums leading-none text-neutral-800"
                  style={{ height: 180, width: 34 }}
                >
                  {tickValues.map((v) => (
                    <span key={v} className="block text-right">
                      {v}
                    </span>
                  ))}
                </div>
                <div className="flex flex-col items-center gap-0.5">
                  <span className="text-[10px] font-bold text-neutral-900">dB</span>
                  <div
                    className="rounded-sm border border-neutral-300"
                    style={{
                      height: 180,
                      width: 14,
                      background: legendGradient,
                    }}
                  />
                </div>
              </div>
            )}
          </div>
        </div>
      </Draggable>
    </div>
  )
}

