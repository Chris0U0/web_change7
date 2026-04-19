import useSimulationStore, {
  useSimulationParamsStore,
} from '@/store/simulation'
import { toast } from 'sonner'
import {
  LineChartIcon,
  // PerformanceIcon,
  StopIcon,
  TriangleRightIcon,
} from './icons'
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from '@/components/ui/tooltip'
import { useEffect, useMemo, useRef, useState } from 'react'
import { buildUrl } from '@/lib/utils'
import LinePlot from './LinePlot'
import HdfemPsLinePlot from './HdfemPsLinePlot'
import useFileStore from '@/store/file'
import { drawPerformance } from '@/lib/performance-test'

const FetchStatusEnum = {
  NotStart: 'notStart',
  Fetching: 'fetching',
  Done: 'done',
  Error: 'error',
  Abort: 'abort',
}

interface PerformanceInfo {
  render: number
  data: number
}

function Header() {
  const name = useSimulationParamsStore('name')
  const frequencyStart = useSimulationParamsStore('frequencyStart')
  const frequencyEnd = useSimulationParamsStore('frequencyEnd')
  const deviation = useSimulationParamsStore('deviation')
  const count = useSimulationParamsStore('count')
  const dirname = useSimulationParamsStore('dirname')
  const method = useSimulationParamsStore('method')
  const setSimulationData = useSimulationStore('setSimulationData')
  const setSimulationCompleted = useSimulationStore('setSimulationCompleted')
  const setFile = useFileStore('setFile')
  const antennaArray = useFileStore('antennaArray')
  const renderCompleted = useFileStore('renderCompleted')
  const renderDuration = useFileStore('renderDuration')
  const dataHandleDuration = useFileStore('dataHandleDuration')
  const performanceInfoRef = useRef<PerformanceInfo[]>([])
  const [performanceTestStart, setPerformanceTestStart] = useState(false)
  const [fetchStatus, setFetchStatus] = useState(FetchStatusEnum.NotStart)
  const [isDone, setIsDone] = useState(false)
  const [plotVisible, setPlotVisible] = useState(false)
  const controllrRef = useRef<AbortController>()

  function abortFetch() {
    const isAbourt =
      fetchStatus === FetchStatusEnum.Fetching && controllrRef.current
    if (isAbourt) {
      controllrRef.current!.abort()
      setFetchStatus(FetchStatusEnum.Abort)
      setSimulationCompleted(false)
    }
    return isAbourt
  }
  async function clickHandler() {
    const isAbourt = abortFetch()
    if (isAbourt) {
      return
    }
    try {
      setFetchStatus(FetchStatusEnum.Fetching)
      setIsDone(false)
      setSimulationCompleted(false)
      setSimulationData('')
      const controller = new AbortController()
      const step =
        frequencyEnd && frequencyStart && count && count > 1
          ? (+frequencyEnd - +frequencyStart) / (count - 1)
          : undefined
      if (Number.isNaN(step)) {
        throw new Error('频率范围和频率点数不合法')
      }
      const queryUrl = buildUrl({
        url: 'http://localhost:3000/exec',
        params: {
          name,
          frequencyStart,
          dirname,
          deviation,
          frequencyEnd,
          step,
          method, // 添加 method 参数，用于判断使用哪个引擎
        },
      })
      const response = await fetch(queryUrl, { signal: controller.signal })
      if (response.status === 400) {
        const text = await response.text()
        throw new Error(text)
      }
      controllrRef.current = controller
      if (!response.body) {
        throw new Error('No response body')
      }
      const reader = response.body.getReader()
      const textDecoder = new TextDecoder()
      let isDoneValue = false
      let output = ''

      while (!isDoneValue) {
        const { done, value } = await reader.read()

        if (done) {
          isDoneValue = true
          setIsDone(true)
          setSimulationCompleted(true)
          break
        }
        const chunkText = textDecoder.decode(value)
        output += chunkText
        setSimulationData(output)
      }
      setFetchStatus(FetchStatusEnum.Done)
    } catch (error: any) {
      toast.error(error.message)
      setFetchStatus(FetchStatusEnum.Error)
      setSimulationCompleted(false)
    }
  }

  function showPlotHandler() {
    if (!isDone) {
      toast.error('仿真未完成')
      return
    }
    setPlotVisible(true)
  }

  async function performanceTest() {
    let testIndex = performanceInfoRef.current.length + 1
    if (testIndex <= 22 && performanceTestStart) {
      // 预热: 1  2  3  4  5  6  7  8  9  10 11
      // 测试: 12 13 14 15 16 17 18 19 20 21 22
      if (testIndex > 11) {
        testIndex = testIndex - 11
      }
      // 性能测试代码
      const name = `网格文件${testIndex}`
      const urlPrefix = `/benchmark/${name}/box_block0.`
      const node = await fetch(urlPrefix + 'node').then((res) => res.text())
      const tetra = await fetch(urlPrefix + 'tetra').then((res) => res.text())
      const bc = await fetch(urlPrefix + 'bc').then((res) => res.text())
      const bcmap = await fetch(urlPrefix + 'bcmap').then((res) => res.text())
      setFile([
        { name: 'domain', content: name },
        { name: 'node', content: node },
        { name: 'tetra', content: tetra },
        { name: 'bc', content: bc },
        { name: 'bcmap', content: bcmap },
      ])
      setTimeout(performanceTest, 1000)
    }
  }

  useEffect(() => {
    const keydownHandler = (event: KeyboardEvent) => {
      if (event.ctrlKey && event.key === 'c') {
        abortFetch()
      }
    }
    document.addEventListener('keydown', keydownHandler)
    return () => {
      document.removeEventListener('keydown', keydownHandler)
    }
  }, [])

  useEffect(() => {
    if (fetchStatus !== FetchStatusEnum.NotStart) {
      if (fetchStatus === FetchStatusEnum.Abort) {
        toast.info('仿真已终止')
      } else if (fetchStatus === FetchStatusEnum.Done) {
        toast.info('仿真完成')
      }
      // error 处理在 clickHandler 中
    }
  }, [fetchStatus])

  useEffect(() => {
    if (!performanceTestStart) {
      return
    }
    performanceTest()
  }, [performanceTestStart])

  useEffect(() => {
    if (!renderCompleted) {
      return
    }
    performanceInfoRef.current.push({
      render: renderDuration,
      data: dataHandleDuration,
    })
    if (performanceInfoRef.current.length === 22) {
      drawPerformance(performanceInfoRef.current.slice(11))
      setPerformanceTestStart(false)
    }
  }, [renderCompleted, renderDuration, dataHandleDuration])

  const RunNode = useMemo(() => {
    if (fetchStatus === FetchStatusEnum.Fetching) {
      return <StopIcon />
    }
    return <TriangleRightIcon />
  }, [fetchStatus])

  return (
    <div className="bg-sidebar px-4 fixed text-lg flex gap-4 items-center top-0 left-[--sidebar-width] right-0 h-16 overflow-auto border-b z-50">
      <div onClick={clickHandler}>
        <Tooltip>
          <TooltipTrigger>{RunNode}</TooltipTrigger>
          <TooltipContent>
            {fetchStatus === FetchStatusEnum.Fetching && '停止'}仿真
          </TooltipContent>
        </Tooltip>
      </div>
      <div onClick={showPlotHandler}>
        <Tooltip>
          <TooltipTrigger>
            <LineChartIcon />
          </TooltipTrigger>
          <TooltipContent>查看S参数</TooltipContent>
        </Tooltip>
      </div>
      {/* <div
        onClick={() => {
          performanceInfoRef.current = []
          setPerformanceTestStart(true)
        }}
      >
        <Tooltip>
          <TooltipTrigger>
            <PerformanceIcon />
          </TooltipTrigger>
          <TooltipContent>性能分析</TooltipContent>
        </Tooltip>
      </div> */}
      {isDone && plotVisible && (
        <>
          {antennaArray ? (
            <HdfemPsLinePlot hidden={() => setPlotVisible(false)} />
          ) : (
            <LinePlot hidden={() => setPlotVisible(false)} />
          )}
        </>
      )}
    </div>
  )
}

export default Header
