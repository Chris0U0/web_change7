import { memo, useState } from 'react'
import { Input } from './ui/input'
import { Label } from './ui/label'
import { Button } from './ui/button'
import {
  Select,
  SelectContent,
  SelectGroup,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from './ui/select'
import { useSimulationParamsStore } from '@/store/simulation'
import { toast } from 'sonner'
import { buildUrl } from '@/lib/utils'
import useFileStore from '@/store/file'
import ArrayDesign from './ArrayDesign'
import useSimulationStore from '@/store/simulation'

type PartitionType = 'object' | 'metis' | 'grid' | 'axis'

const Hammer = memo(() => {
  const name = useSimulationParamsStore('name')
  const dirname = useSimulationParamsStore('dirname')
  const isDesigning = useSimulationStore('isDesigning')
  const setFile = useFileStore('setFile')
  const coordinateBounds = useFileStore('coordinateBounds')
  const setAnalysisDuration = useFileStore('setAnalysisDuration')
  const [partitionType, setPartitionType] = useState<PartitionType>('object')
  const [metisCount, setMetisCount] = useState<string>('')
  const [gridX, setGridX] = useState<string>('')
  const [gridY, setGridY] = useState<string>('')
  const [gridZ, setGridZ] = useState<string>('')
  const [axisParams, setAxisParams] = useState<
    Array<{
      axis: 'x' | 'y' | 'z'
      count: number
      positions: number[]
      positionsStr: string // 保存原始输入字符串
    }>
  >([])
  const [loading, setLoading] = useState(false)

  const loadPartitionFiles = async (partitionGroupDir: string, analysisStartTime: number) => {
    try {
      const queryUrl = buildUrl({
        url: 'http://localhost:3000/read-partition',
        params: {
          partitionGroupDir,
        },
      })

      const response = await fetch(queryUrl)
      const result = await response.json()

      if (!response.ok || result.error) {
        throw new Error(result.error || '读取 partition 文件失败')
      }

      if (!result.files || result.files.length === 0) {
        throw new Error('未找到任何 partition 文件')
      }

      // 更新文件状态
      const success = setFile(result.files)
      
      // 记录分析结束时间并设置
      const analysisEndTime = Date.now()
      const analysisDuration = analysisEndTime - analysisStartTime
      setAnalysisDuration(analysisDuration)
      
      if (success) {
        toast.success('子网格文件已加载，正在渲染...')
      } else {
        console.error('文件格式错误，文件列表:', result.files.map((f: any) => f.name))
        toast.error('文件格式错误，无法加载子网格。请检查文件是否包含 node、tetra、bcmap 文件')
      }
    } catch (error: any) {
      console.error('加载子网格失败:', error)
      toast.error(`加载子网格失败: ${error.message}`)
    }
  }

  const handlePartition = async () => {
    if (!name || !dirname) {
      toast.error('请先导入工程文件夹')
      return
    }

    // 记录分析开始时间（从点击划分按钮开始）
    const analysisStartTime = Date.now()

    setLoading(true)
    try {
      const params: Record<string, string> = {
        name,
        dirname,
        type: partitionType,
      }

      if (partitionType === 'metis') {
        if (!metisCount || parseInt(metisCount, 10) <= 0) {
          toast.error('请输入有效的 METIS 划分数量')
          setLoading(false)
          return
        }
        params.metisCount = metisCount
      } else if (partitionType === 'grid') {
        if (
          !gridX ||
          !gridY ||
          !gridZ ||
          parseInt(gridX, 10) <= 0 ||
          parseInt(gridY, 10) <= 0 ||
          parseInt(gridZ, 10) <= 0
        ) {
          toast.error('请输入有效的 grid 划分参数')
          setLoading(false)
          return
        }
        params.gridX = gridX
        params.gridY = gridY
        params.gridZ = gridZ
      } else if (partitionType === 'axis') {
        if (axisParams.length === 0) {
          toast.error('请至少添加一个坐标轴参数')
          setLoading(false)
          return
        }
        // 提交时只发送 positions 数组，不发送 positionsStr
        const axisParamsForSubmit = axisParams.map(({ positionsStr, ...rest }) => rest)
        params.axisParams = encodeURIComponent(JSON.stringify(axisParamsForSubmit))
      }

      const queryUrl = buildUrl({
        url: 'http://localhost:3000/hammer',
        params,
      })

      const response = await fetch(queryUrl)
      const result = await response.json()

      if (!response.ok || result.error) {
        throw new Error(result.error || 'HAMMER 命令执行失败')
      }

      toast.success(`划分完成！生成了 ${result.partitionCount} 个子网格`)

      // 自动读取 partition 文件并更新状态
      if (result.partitionGroupDir) {
        try {
          await loadPartitionFiles(result.partitionGroupDir, analysisStartTime)
        } catch (error: any) {
          // 自动加载失败，但不影响主流程
        }
      } else {
        toast.warning('划分完成，但无法自动加载文件，请手动重新导入')
      }
    } catch (error: any) {
      toast.error(error.message)
    } finally {
      setLoading(false)
    }
  }



  const addAxisParam = () => {
    // 限制最多3个坐标轴（x、y、z）
    if (axisParams.length >= 3) {
      toast.warning('最多只能添加3个坐标轴（x、y、z）')
      return
    }
    setAxisParams([
      ...axisParams,
      { axis: 'x', count: 0, positions: [], positionsStr: '' },
    ])
  }

  const removeAxisParam = (index: number) => {
    setAxisParams(axisParams.filter((_, i) => i !== index))
  }

  const updateAxisParam = (
    index: number,
    field: 'axis' | 'count',
    value: string | number,
  ) => {
    const newParams = [...axisParams]
    if (field === 'axis') {
      newParams[index].axis = value as 'x' | 'y' | 'z'
    } else {
      newParams[index].count = value as number
    }
    setAxisParams(newParams)
  }

  const updateAxisPositions = (index: number, positionsStr: string) => {
    const newParams = [...axisParams]
    // 保存原始输入字符串
    newParams[index].positionsStr = positionsStr
    // 同时更新解析后的数字数组（用于提交时验证）
    const positions = positionsStr
      .split(',')
      .map((s) => parseFloat(s.trim()))
      .filter((n) => !isNaN(n))
    newParams[index].positions = positions
    setAxisParams(newParams)
  }

  // 检查 axis 划分的平面位置是否在坐标范围内
  const isAxisPositionsValid = (): boolean => {
    if (partitionType !== 'axis' || !coordinateBounds || axisParams.length === 0) {
      return true // 非 axis 类型或没有坐标范围时，不阻止
    }
    for (const param of axisParams) {
      const bounds =
        param.axis === 'x'
          ? { min: coordinateBounds.xMin, max: coordinateBounds.xMax }
          : param.axis === 'y'
            ? { min: coordinateBounds.yMin, max: coordinateBounds.yMax }
            : { min: coordinateBounds.zMin, max: coordinateBounds.zMax }
      for (const pos of param.positions) {
        if (pos < bounds.min || pos > bounds.max) {
          return false
        }
      }
    }
    return true
  }

  return (
    <div className="mt-2">
      <div className="grid w-full max-w-sm items-center gap-1.5">
        <Label>划分类型</Label>
        <Select
          value={partitionType}
          onValueChange={(value) => setPartitionType(value as PartitionType)}
        >
          <SelectTrigger className="w-[180px]">
            <SelectValue placeholder="选择划分类型" />
          </SelectTrigger>
          <SelectContent>
            <SelectGroup>
              <SelectItem value="object">Object 划分</SelectItem>
              <SelectItem value="metis">METIS 划分</SelectItem>
              <SelectItem value="grid">Grid 划分</SelectItem>
              <SelectItem value="axis">Axis 划分</SelectItem>
            </SelectGroup>
          </SelectContent>
        </Select>
      </div>

      {partitionType === 'metis' && (
        <div className="grid w-full mt-2 max-w-sm items-center gap-1.5">
          <Label>划分数量</Label>
          <Input
            type="number"
            value={metisCount}
            onChange={(e) => setMetisCount(e.target.value)}
            placeholder="输入子网格数量"
          />
        </div>
      )}

      {partitionType === 'grid' && (
        <>
          <div className="grid w-full mt-2 max-w-sm items-center gap-1.5">
            <Label>X 轴划分</Label>
            <Input
              type="number"
              value={gridX}
              onChange={(e) => setGridX(e.target.value)}
              placeholder="X 轴等分数"
            />
          </div>
          <div className="grid w-full mt-2 max-w-sm items-center gap-1.5">
            <Label>Y 轴划分</Label>
            <Input
              type="number"
              value={gridY}
              onChange={(e) => setGridY(e.target.value)}
              placeholder="Y 轴等分数"
            />
          </div>
          <div className="grid w-full mt-2 max-w-sm items-center gap-1.5">
            <Label>Z 轴划分</Label>
            <Input
              type="number"
              value={gridZ}
              onChange={(e) => setGridZ(e.target.value)}
              placeholder="Z 轴等分数"
            />
          </div>
        </>
      )}

      {partitionType === 'axis' && (
        <div className="mt-2">
          <div className="flex items-center justify-between mb-2">
            <Label>坐标轴参数</Label>
            <Button
              size="sm"
              variant="outline"
              onClick={addAxisParam}
              disabled={axisParams.length >= 3}
            >
              添加坐标轴 {axisParams.length >= 3 ? '(已达上限)' : ''}
            </Button>
          </div>
          {axisParams.map((param, index) => {
            return (
              <div key={index} className="mb-2 p-2 border rounded">
                <div className="grid grid-cols-2 gap-2 mb-2">
                  <Select
                    value={param.axis}
                    onValueChange={(value) =>
                      updateAxisParam(index, 'axis', value)
                    }
                  >
                    <SelectTrigger>
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value="x">X 轴</SelectItem>
                      <SelectItem value="y">Y 轴</SelectItem>
                      <SelectItem value="z">Z 轴</SelectItem>
                    </SelectContent>
                  </Select>
                  <Input
                    type="number"
                    value={param.count === 0 ? '' : param.count}
                    onChange={(e) => {
                      const value = e.target.value
                      // 只允许数字输入，空值或纯数字
                      if (value === '' || /^\d+$/.test(value)) {
                        updateAxisParam(
                          index,
                          'count',
                          value === '' ? 0 : parseInt(value, 10),
                        )
                      }
                    }}
                    onKeyDown={(e) => {
                      // 只允许数字和控制键
                      const allowedKeys = [
                        'Backspace',
                        'Delete',
                        'ArrowLeft',
                        'ArrowRight',
                        'ArrowUp',
                        'ArrowDown',
                        'Tab',
                        'Enter',
                        'Home',
                        'End',
                      ]
                      const isNumber = /^[0-9]$/.test(e.key)
                      const isAllowed = allowedKeys.includes(e.key)
                      // 允许 Ctrl/Cmd + A/C/V/X/Z/Y
                      const isCtrlCmd = e.ctrlKey || e.metaKey

                      if (!isNumber && !isAllowed && !isCtrlCmd) {
                        e.preventDefault()
                      }
                    }}
                    placeholder="平面数量"
                    min="0"
                  />
                </div>
                {coordinateBounds ? (
                  <div className="text-sm text-gray-500 mb-1">
                    {param.axis === 'x' &&
                      `X轴坐标区间: ${coordinateBounds.xMin.toFixed(1)} - ${coordinateBounds.xMax.toFixed(1)}`}
                    {param.axis === 'y' &&
                      `Y轴坐标区间: ${coordinateBounds.yMin.toFixed(1)} - ${coordinateBounds.yMax.toFixed(1)}`}
                    {param.axis === 'z' &&
                      `Z轴坐标区间: ${coordinateBounds.zMin.toFixed(1)} - ${coordinateBounds.zMax.toFixed(1)}`}
                  </div>
                ) : (
                  <div className="text-sm text-gray-400 mb-1">
                    坐标区间未加载
                  </div>
                )}
                <Input
                  type="text"
                  value={param.positionsStr}
                  onChange={(e) => updateAxisPositions(index, e.target.value)}
                  placeholder="平面位置（逗号分隔，如：0.1, 0.2）"
                />
                <Button
                  size="sm"
                  variant="destructive"
                  className="mt-2"
                  onClick={() => removeAxisParam(index)}
                >
                  删除
                </Button>
              </div>
            )
          })}
        </div>
      )}

      <div className="mt-4">
        <Button
          onClick={handlePartition}
          disabled={loading || !name || !dirname || !isAxisPositionsValid() || isDesigning}
          className="w-full"
        >
          {loading ? '划分中...' : '执行划分'}
        </Button>
      </div>
    </div>
  )
})

export default Hammer

