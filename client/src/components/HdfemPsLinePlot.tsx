import Draggable from 'react-draggable'
import { useEffect, useMemo, useRef, useState } from 'react'
import Chart from '@/lib/chart'
import { CloseIcon } from './icons'
import useFileStore from '@/store/file'
import { useSimulationParamsStore } from '@/store/simulation'
import useSimulationStore from '@/store/simulation'
import { buildUrl } from '@/lib/utils'
import { allCommonColors } from '@/lib/colors'

interface HdfemPsLinePlotProps {
  hidden: () => void
}

interface SparData {
  frequencies: number[]
  domains: Map<number, number[]> // domainId -> [amplitude1, amplitude2, ...]
  phases: Map<number, number[]> // domainId -> [phase1, phase2, ...]
}

type DisplayForm = 'dB' | 'dB_10normalize' | 'dB_20normalize' | 'absolute' | 'phase'

interface SingleFrequencySparData {
  domain: number
  abs: number
  arg: number
}

/** 单点频仿真结束时输出中的标记，用于判断可去请求 read-spar 单点频结果 */
const SingleFreqDoneMarker = '求解完成'

function parseSparText(
  text: string,
): { frequencies: number[]; domainDataMap: Map<number, number[]>; domainPhaseMap: Map<number, number[]> } {
  const lines = text.trim().split(/\r?\n/)
  if (lines.length === 0) throw new Error('文件为空')
  const frequencies: number[] = []
  const domainDataMap = new Map<number, number[]>()
  const domainPhaseMap = new Map<number, number[]>()

  let i = 0
  while (i < lines.length) {
    const line = lines[i].trim()
    if (!line) {
      i++
      continue
    }
    const freqParts = line.split(/\s+/)
    if (freqParts.length < 2) {
      i++
      continue
    }
    const frequency = parseFloat(freqParts[0])
    const domainCount = parseInt(freqParts[1], 10)
    if (isNaN(frequency) || isNaN(domainCount)) {
      i++
      continue
    }
    frequencies.push(frequency)
    const freqIndex = frequencies.length - 1
    for (let j = 0; j < domainCount && i + 1 + j < lines.length; j++) {
      const domainLine = lines[i + 1 + j].trim()
      if (!domainLine) continue
      const domainParts = domainLine.split(/\s+/).filter((p) => p.length > 0)
      if (domainParts.length >= 4) {
        const domainId = parseInt(domainParts[0], 10)
        const amplitude = parseFloat(domainParts[2])
        const phase = parseFloat(domainParts[3])
        if (!isNaN(domainId) && !isNaN(amplitude) && !isNaN(phase)) {
          if (!domainDataMap.has(domainId)) domainDataMap.set(domainId, [])
          const amplitudes = domainDataMap.get(domainId)!
          while (amplitudes.length < freqIndex) amplitudes.push(0)
          amplitudes.push(amplitude)
          if (!domainPhaseMap.has(domainId)) domainPhaseMap.set(domainId, [])
          const phases = domainPhaseMap.get(domainId)!
          while (phases.length < freqIndex) phases.push(0)
          phases.push(phase)
        }
      }
    }
    i += 1 + domainCount
  }
  domainDataMap.forEach((amplitudes) => {
    while (amplitudes.length < frequencies.length) amplitudes.push(0)
  })
  domainPhaseMap.forEach((phases) => {
    while (phases.length < frequencies.length) phases.push(0)
  })
  return { frequencies, domainDataMap, domainPhaseMap }
}

function HdfemPsLinePlot({ hidden }: HdfemPsLinePlotProps) {
  const domRef = useRef<HTMLCanvasElement>(null)
  const chartRef = useRef<InstanceType<typeof Chart>>()
  const antennaArray = useFileStore('antennaArray')
  const name = useSimulationParamsStore('name')
  const dirname = useSimulationParamsStore('dirname')
  const simulationData = useSimulationStore('data')
  const frequencyEnd = useSimulationParamsStore('frequencyEnd')
  const frequencyStart = useSimulationParamsStore('frequencyStart')
  
  const [sparData, setSparData] = useState<SparData | null>(null)
  const [singleFreqData, setSingleFreqData] = useState<SingleFrequencySparData[] | null>(null)
  const [domainVisibility, setDomainVisibility] = useState<Map<number, boolean>>(new Map())
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [isSingleFrequency, setIsSingleFrequency] = useState(false)
  const [displayForm, setDisplayForm] = useState<DisplayForm>('dB')

  // 获取 block0 的所有 domain 编号
  const block0Domains = useMemo(() => {
    if (!antennaArray) return []
    return antennaArray.domains
      .filter((domain) => domain.blockId === 0)
      .map((domain) => domain.id)
      .sort((a, b) => a - b)
  }, [antennaArray])

  // 初始化 domain 可见性（默认全选）
  useEffect(() => {
    if (block0Domains.length > 0) {
      const visibility = new Map<number, boolean>()
      block0Domains.forEach((domainId) => {
        visibility.set(domainId, true)
      })
      setDomainVisibility(visibility)
    }
  }, [block0Domains])

  // 检测单频点模式并解析数据
  useEffect(() => {
    if (!name || !dirname) {
      setError('缺少必要参数：name 或 dirname')
      setLoading(false)
      return
    }

    const isSingleFreq = !frequencyEnd

    if (isSingleFreq) {
      // 单频点模式：仿真结束后通过 read-spar?singleFreq=1 读取（后端解压 Cpu_0.tar.gz、merge_sol、读 .spar）
      if (!simulationData.includes(SingleFreqDoneMarker)) {
        return // 未跑完，不请求
      }
      const queryUrl = buildUrl({
        url: 'http://localhost:3000/read-spar',
        params: { dirname, singleFreq: '1' },
      })
      fetch(queryUrl)
        .then((res) => {
          if (!res.ok) {
            return res.text().then((text) => {
              throw new Error(text || '无法读取单点频 .spar 结果')
            })
          }
          return res.text()
        })
        .then((text) => {
          const parsed = parseSparText(text)
          if (parsed.frequencies.length === 1) {
            const singleFreq: SingleFrequencySparData[] = []
            parsed.domainDataMap.forEach((amplitudes, domainId) => {
              const phases = parsed.domainPhaseMap.get(domainId) || []
              singleFreq.push({
                domain: domainId,
                abs: amplitudes[0] ?? 0,
                arg: phases[0] ?? 0,
              })
            })
            setSingleFreqData(singleFreq)
            setIsSingleFrequency(true)
          } else {
            setSparData({
              frequencies: parsed.frequencies,
              domains: parsed.domainDataMap,
              phases: parsed.domainPhaseMap,
            })
            setIsSingleFrequency(false)
          }
          setLoading(false)
        })
        .catch((err) => {
          setError(err.message || '读取单点频结果失败')
          setLoading(false)
        })
      return
    }

    // 扫频模式：通过 API 读取 name_sweep.spar
    const queryUrl = buildUrl({
      url: 'http://localhost:3000/read-spar',
      params: { name, dirname },
    })

    fetch(queryUrl)
      .then((res) => {
        if (!res.ok) {
          return res.text().then((text) => {
            throw new Error(text || `无法读取文件: ${name}_sweep.spar`)
          })
        }
        return res.text()
      })
      .then((text) => {
        const parsed = parseSparText(text)
        setSparData({
          frequencies: parsed.frequencies,
          domains: parsed.domainDataMap,
          phases: parsed.domainPhaseMap,
        })
        setIsSingleFrequency(false)
        setLoading(false)
      })
      .catch((err) => {
        setError(err.message || '读取文件失败')
        setLoading(false)
      })
  }, [name, dirname, frequencyEnd, simulationData])

  // 根据显示形式转换数据
  const transformData = (amplitude: number, phase: number, form: DisplayForm): number => {
    switch (form) {
      case 'dB':
        return 20 * Math.log10(amplitude || 1e-10)
      case 'dB_10normalize':
        return 10 * Math.log10(amplitude || 1e-10)
      case 'dB_20normalize':
        return 20 * Math.log10(amplitude || 1e-10)
      case 'absolute':
        return Math.abs(20 * Math.log10(amplitude || 1e-10))
      case 'phase':
        return phase
      default:
        return 20 * Math.log10(amplitude || 1e-10)
    }
  }

  // 获取 Y 轴标签
  const getYAxisLabel = (form: DisplayForm): string => {
    switch (form) {
      case 'dB':
        return '幅值[dB]'
      case 'dB_10normalize':
        return '幅值[dB 10normalize]'
      case 'dB_20normalize':
        return '幅值[dB 20normalize]'
      case 'absolute':
        return '幅值[绝对值]'
      case 'phase':
        return '相位[度]'
      default:
        return '幅值[dB]'
    }
  }

  // 更新图表
  useEffect(() => {
    if (!domRef.current || block0Domains.length === 0) return
    
    // 单频点模式
    if (isSingleFrequency && singleFreqData) {
      if (chartRef.current) {
        chartRef.current.destroy()
      }

      const chartDom = domRef.current
      const freqStart = parseFloat(frequencyStart || '0')
      
      // 准备数据集 - 散点图，每个domain一个点
      const visibleDomains = block0Domains.filter((domainId) => domainVisibility.get(domainId) !== false)
      const datasets = visibleDomains.map((domainId, index) => {
        const domainData = singleFreqData.find(d => d.domain === domainId)
        if (!domainData) return null
        
        const value = transformData(domainData.abs, domainData.arg, displayForm)
        const color = allCommonColors[index % allCommonColors.length]

        return {
          label: `domain ${domainId}`,
          data: [{ x: freqStart, y: value }],
          borderWidth: 0,
          backgroundColor: color,
          pointRadius: 4,
          pointHoverRadius: 6,
        }
      }).filter(d => d !== null) as any[]

      chartRef.current = new Chart(chartDom, {
        type: 'scatter',
        data: {
          datasets: datasets as any,
        },
        options: {
          plugins: {
            title: {
              display: true,
              text: 's parameter single frequency results',
            },
            legend: {
              display: true,
              position: 'right',
              labels: {
                usePointStyle: true,
                pointStyle: 'circle',
                padding: 10,
              },
            },
          },
          scales: {
            x: {
              display: true,
              title: {
                display: true,
                text: 'Frequency [MHz]',
              },
            },
            y: {
              display: true,
              title: {
                display: true,
                text: getYAxisLabel(displayForm),
              },
            },
          },
        },
      })
      return
    }
    
    // 扫频模式
    if (!sparData) return

    if (chartRef.current) {
      chartRef.current.destroy()
    }

    const chartDom = domRef.current

    // 准备数据集
    const visibleDomains = block0Domains.filter((domainId) => domainVisibility.get(domainId) !== false)
    const datasets = visibleDomains.map((domainId, index) => {
      const amplitudes = sparData.domains.get(domainId) || []
      const phases = sparData.phases.get(domainId) || []
      // 根据显示形式转换数据
      const transformedData = amplitudes.map((amp, idx) => 
        transformData(amp, phases[idx] || 0, displayForm)
      )
      const color = allCommonColors[index % allCommonColors.length]

      return {
        label: `domain ${domainId}`,
        data: transformedData,
        borderWidth: 1,
        borderColor: color,
        backgroundColor: color,
        pointStyle: 'rect',
        pointRadius: 0,
        pointHoverRadius: 0,
      }
    })

    chartRef.current = new Chart(chartDom, {
      type: 'line',
      data: {
        labels: sparData.frequencies.map((f) => f.toString()),
        datasets,
      },
      options: {
        plugins: {
          title: {
            display: true,
            text: 's parameter sweep results',
          },
          legend: {
            display: true,
            position: 'right',
            labels: {
              usePointStyle: true,
              pointStyle: 'rect',
              padding: 10,
            },
          },
        },
        scales: {
          x: {
            display: true,
            title: {
              display: true,
              text: 'Frequency [MHz]',
            },
          },
          y: {
            display: true,
            title: {
              display: true,
              text: getYAxisLabel(displayForm),
            },
          },
        },
      },
    })
  }, [sparData, singleFreqData, isSingleFrequency, domainVisibility, block0Domains, displayForm, frequencyStart])

  // 全选/取消全选
  const handleSelectAll = (checked: boolean) => {
    const newVisibility = new Map(domainVisibility)
    block0Domains.forEach((domainId) => {
      newVisibility.set(domainId, checked)
    })
    setDomainVisibility(newVisibility)
  }

  // 检查是否全选
  const isAllSelected = useMemo(() => {
    return block0Domains.every((domainId) => domainVisibility.get(domainId) !== false)
  }, [block0Domains, domainVisibility])

  // 切换单个 domain 的显示状态
  const toggleDomain = (domainId: number) => {
    const newVisibility = new Map(domainVisibility)
    newVisibility.set(domainId, !newVisibility.get(domainId))
    setDomainVisibility(newVisibility)
  }

  if (loading) {
    return (
      <Draggable>
        <div
          style={{
            zIndex: 99999,
          }}
          className="fixed top-1/2 left-1/2 transform -translate-x-1/2 -translate-y-1/2 bg-sidebar p-4 rounded-md shadow-sm"
        >
          <div className="absolute top-2 right-2 inline-block" onClick={hidden}>
            <CloseIcon />
          </div>
          <div className="p-4">加载中...</div>
        </div>
      </Draggable>
    )
  }

  if (error) {
    return (
      <Draggable>
        <div
          style={{
            zIndex: 99999,
          }}
          className="fixed top-1/2 left-1/2 transform -translate-x-1/2 -translate-y-1/2 bg-sidebar p-4 rounded-md shadow-sm"
        >
          <div className="absolute top-2 right-2 inline-block" onClick={hidden}>
            <CloseIcon />
          </div>
          <div className="p-4 text-red-500">错误: {error}</div>
        </div>
      </Draggable>
    )
  }

  return (
    <Draggable>
      <div
        style={{
          zIndex: 99999,
        }}
        className="fixed top-1/2 left-1/2 transform -translate-x-1/2 -translate-y-1/2 bg-sidebar p-4 rounded-md shadow-sm"
      >
        <div className="absolute top-2 right-2 inline-block" onClick={hidden}>
          <CloseIcon />
        </div>
        <div className="flex gap-4">
          {/* 图表区域 */}
          <div>
            <canvas width={600} height={400} ref={domRef}></canvas>
          </div>
          {/* 分界线 */}
          <div className="w-px bg-border"></div>
          {/* 控制面板区域（右侧） */}
          <div className="flex flex-col w-48">
            <div className="mb-4">
              {/* Form of results 下拉选择框 */}
              <div className="mb-3">
                <label className="text-sm font-bold mb-1 block">Form of results</label>
                <select
                  value={displayForm}
                  onChange={(e) => setDisplayForm(e.target.value as DisplayForm)}
                  className="w-full px-2 py-1 text-sm bg-sidebar border border-border rounded cursor-pointer focus:outline-none focus:ring-1 focus:ring-neutral-300"
                >
                  <option value="dB">dB</option>
                  <option value="dB_10normalize">dB 10normalize</option>
                  <option value="dB_20normalize">dB 20normalize</option>
                  <option value="absolute">绝对值</option>
                  <option value="phase">相位</option>
                </select>
              </div>
              <div className="flex items-center gap-2 mb-2">
                <input
                  type="checkbox"
                  checked={isAllSelected}
                  onChange={(e) => handleSelectAll(e.target.checked)}
                  className="cursor-pointer"
                />
                <label className="text-sm font-bold cursor-pointer" onClick={() => handleSelectAll(!isAllSelected)}>
                  全选
                </label>
              </div>
              <div className="max-h-96 overflow-y-auto space-y-1 pr-2">
                {block0Domains.map((domainId) => (
                  <div key={domainId} className="flex items-center gap-2">
                    <input
                      type="checkbox"
                      checked={domainVisibility.get(domainId) !== false}
                      onChange={() => toggleDomain(domainId)}
                      className="cursor-pointer"
                    />
                    <label className="text-sm cursor-pointer" onClick={() => toggleDomain(domainId)}>
                      domain {domainId}
                    </label>
                  </div>
                ))}
              </div>
            </div>
          </div>
        </div>
      </div>
    </Draggable>
  )
}

export default HdfemPsLinePlot

