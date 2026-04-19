import { useEffect, useMemo, useState } from 'react'
import { toast } from 'sonner'
import { buildUrl } from '@/lib/utils'
import useSimulationStore, { FrequencyEnum, useSimulationParamsStore } from '@/store/simulation'
import {
  Select,
  SelectContent,
  SelectGroup,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from './ui/select'
import { Button } from './ui/button'
import { N2fDirectionPlotModal } from './N2fDirectionPlotModal'
import { LineChartIcon } from './icons'
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from '@/components/ui/tooltip'

interface N2fFrequencyOption {
  index: number
  folder: string
  frequency: number | null
}

function formatFrequencyMHz(value: number | null): string {
  if (value == null || Number.isNaN(value)) return ''
  return `${value.toFixed(2)} MHz`
}

export function AntennaArrayN2f() {
  const name = useSimulationParamsStore('name')
  const dirname = useSimulationParamsStore('dirname')
  const resolveType = useSimulationParamsStore('resolveType')
  const simulationCompleted = useSimulationStore('simulationCompleted')
  const appendSimulationData = useSimulationStore('appendSimulationData')

  const [options, setOptions] = useState<N2fFrequencyOption[]>([])
  const [selectedIndex, setSelectedIndex] = useState<string>('')
  const [loadingOptions, setLoadingOptions] = useState(false)
  const [plotOpen, setPlotOpen] = useState(false)
  const [plotFreqIndex, setPlotFreqIndex] = useState<number | null>(null)
  const [running, setRunning] = useState(false)

  const shouldShow = useMemo(() => {
    return simulationCompleted && resolveType === FrequencyEnum.multi
  }, [simulationCompleted, resolveType])

  useEffect(() => {
    if (!shouldShow || !name || !dirname) {
      setOptions([])
      setSelectedIndex('')
      return
    }
    setLoadingOptions(true)
    const queryUrl = buildUrl({
      url: 'http://localhost:3000/n2f-frequencies',
      params: { name, dirname },
    })
    fetch(queryUrl)
      .then(async (res) => {
        if (!res.ok) {
          throw new Error((await res.text()) || '读取扫频频点失败')
        }
        return res.json()
      })
      .then((result) => {
        const list = (result?.frequencies || []) as N2fFrequencyOption[]
        setOptions(list)
        if (list.length > 0) {
          setSelectedIndex(String(list[0].index))
        }
      })
      .catch((error: any) => {
        toast.error(error?.message || '读取扫频频点失败')
      })
      .finally(() => {
        setLoadingOptions(false)
      })
  }, [shouldShow, name, dirname])

  const runN2f = async () => {
    if (!name || !dirname) {
      toast.error('缺少 name 或 dirname')
      return
    }
    if (!selectedIndex) {
      toast.error('请选择频率点')
      return
    }
    if (options.length === 0) {
      toast.error('未识别到 freq_i，请先检查后端 result_files 目录')
      return
    }
    try {
      setRunning(true)
      appendSimulationData(`\n[n2f] 开始执行，频点索引 freq_${selectedIndex}\n`)
      const queryUrl = buildUrl({
        url: 'http://localhost:3000/run-n2f',
        params: { name, dirname, freqIndex: selectedIndex },
      })
      const response = await fetch(queryUrl)
      const text = await response.text()
      if (!response.ok) {
        throw new Error(text || '执行 n2f 失败')
      }

      let payload: any = null
      try {
        payload = JSON.parse(text)
      } catch {
        // keep raw text
      }

      const output = payload?.output || text
      const warning = payload?.warning
      const freqIndexNum = payload?.freqIndex || Number(selectedIndex)

      if (warning) {
        appendSimulationData(
          `[n2f] 执行完成（freq_${freqIndexNum}）\n[n2f] 警告：${warning}\n${output}\n`,
        )
        toast.warning(`n2f 执行完成：${warning}`)
      } else {
        appendSimulationData(
          `[n2f] 执行完成（freq_${freqIndexNum}）\n${output}\n`,
        )
        toast.success('n2f 执行完成')
      }
    } catch (error: any) {
      appendSimulationData(
        `[n2f] 执行失败：${error?.message || 'unknown error'}\n`,
      )
      toast.error(error?.message || '执行 n2f 失败')
    } finally {
      setRunning(false)
    }
  }

  const openPlot = () => {
    if (!name || !dirname) {
      toast.error('缺少 name 或 dirname')
      return
    }
    if (!selectedIndex) {
      toast.error('请选择频率点')
      return
    }
    setPlotFreqIndex(Number(selectedIndex))
    setPlotOpen(true)
  }

  if (!shouldShow) {
    return null
  }

  return (
    <div className="mt-4 space-y-2">
      <div className="flex items-center justify-between">
        <div className="text-sm font-bold">方向图</div>
        <div className="flex items-center gap-2">
          <Button
            variant="outline"
            size="sm"
            onClick={runN2f}
            disabled={running || loadingOptions || options.length === 0}
            className="h-7 px-2 text-xs"
          >
            {running ? '执行中...' : '确认'}
          </Button>
          <Tooltip>
            <TooltipTrigger asChild>
              <Button
                variant="outline"
                size="icon"
                onClick={openPlot}
                disabled={loadingOptions || options.length === 0}
                className="h-7 w-7"
              >
                <LineChartIcon className="h-4 w-4" />
              </Button>
            </TooltipTrigger>
            <TooltipContent>查看方向图</TooltipContent>
          </Tooltip>
        </div>
      </div>
      <Select value={selectedIndex} onValueChange={setSelectedIndex}>
        <SelectTrigger className="w-[180px]">
          <SelectValue placeholder={loadingOptions ? '读取频点中...' : '选择频率点'} />
        </SelectTrigger>
        <SelectContent>
          <SelectGroup>
            {options.map((item) => (
              <SelectItem key={item.index} value={String(item.index)}>
                {item.frequency == null ? item.folder : formatFrequencyMHz(item.frequency)}
              </SelectItem>
            ))}
          </SelectGroup>
        </SelectContent>
      </Select>

      {plotOpen && plotFreqIndex != null && name && dirname && (
        <N2fDirectionPlotModal
          hidden={() => setPlotOpen(false)}
          name={name}
          dirname={dirname}
          freqIndex={plotFreqIndex}
        />
      )}
    </div>
  )
}
