import { memo, useState } from 'react'
import { Input } from './ui/input'
import { Label } from './ui/label'
import { Button } from './ui/button'
import { useSimulationParamsStore } from '@/store/simulation'
import useSimulationStore from '@/store/simulation'
import useFileStore from '@/store/file'
import { toast } from 'sonner'
import { buildUrl } from '@/lib/utils'

function isIntegerInput(value: string) {
  return /^\d*$/.test(value)
}

function isFloatInput(value: string) {
  return /^\d*(\.\d*)?$/.test(value)
}

const ArrayDesign = memo(() => {
  const name = useSimulationParamsStore('name')
  const dirname = useSimulationParamsStore('dirname')
  const setDirname = useSimulationParamsStore('setDirname')
  
  const setIsDesigning = useSimulationStore('setIsDesigning')
  const isDesigning = useSimulationStore('isDesigning')
  const appendSimulationData = useSimulationStore('appendSimulationData')
  const setSimulationData = useSimulationStore('setSimulationData')
  const setFile = useFileStore('setFile')

  const [nx, setNx] = useState('')
  const [ny, setNy] = useState('')
  const [nair, setNair] = useState('')
  const [precision, setPrecision] = useState('')
  const [loading, setLoading] = useState(false)

  const handleDesign = async () => {
    if (!name || !dirname) {
      toast.error('请先导入工程文件夹')
      return
    }

    const nxNum = parseInt(nx || '0', 10)
    const nyNum = parseInt(ny || '0', 10)
    const nairNum = parseInt(nair || '0', 10)
    const precisionNum = parseFloat(precision || '0')

    if ([nx, ny, nair].some((value) => value && !isIntegerInput(value))) {
      toast.error('Nx、Ny、Nair 必须为整数')
      return
    }

    if (!nair.trim()) {
      toast.error('need Nair')
      return
    }

    if (!precision.trim()) {
      toast.error('need 误差精度')
      return
    }

    if (!isFloatInput(precision)) {
      toast.error('误差精度必须为数字')
      return
    }

    if (nairNum !== 1 && nairNum !== 2) {
      toast.error('Nair error')
      return
    }

    setLoading(true)
    setIsDesigning(true)
    setSimulationData(`开始生成天线阵列: ${nx || 0}x${ny || 0}...\n`)
    
    try {
      const params = {
        name,
        nx: String(nxNum),
        ny: String(nyNum),
        nair: String(nairNum),
        precision: String(precisionNum),
        src: dirname, // 原始目录
      }

      const queryUrl = buildUrl({
        url: 'http://localhost:3000/generate-array',
        params,
      })

      const response = await fetch(queryUrl)
      
      if (!response.ok) {
        const errorText = await response.text()
        throw new Error(errorText || '生成阵列失败')
      }

      // 使用 ReadableStream 处理长连接输出
      const reader = response.body?.getReader()
      if (reader) {
        while (true) {
          const { done, value } = await reader.read()
          if (done) break
          const chunk = new TextDecoder().decode(value)
          appendSimulationData(chunk)
        }
      }

      const newDirname = `${dirname}_${nxNum}x${nyNum}`
      const reloadProjectUrl = buildUrl({
        url: 'http://localhost:3000/read-project-files',
        params: { dirname: newDirname },
      })
      const reloadResponse = await fetch(reloadProjectUrl)
      const reloadResult = await reloadResponse.json()

      if (!reloadResponse.ok || reloadResult.error) {
        throw new Error(reloadResult.error || '新阵列文件读取失败')
      }

      const loadSuccess = setFile(reloadResult.files)
      if (!loadSuccess) {
        throw new Error('新阵列模型解析失败')
      }

      setDirname(newDirname)
      toast.success('Completed')
      
      // 不再强制刷新页面，而是通过 setDirname 触发状态更新
      // window.location.reload() 

    } catch (error: any) {
      toast.error(`生成失败: ${error.message}`)
      appendSimulationData(`\n错误: ${error.message}\n`)
    } finally {
      setLoading(false)
      setIsDesigning(false)
    }
  }

  return (
    <div className="mt-2 space-y-4">
      <div className="grid grid-cols-2 gap-2">
        <div className="space-y-1">
          <Label>Nx</Label>
          <Input type="number" step="1" value={nx} onChange={(e) => setNx(e.target.value)} placeholder="0" />
        </div>
        <div className="space-y-1">
          <Label>Ny</Label>
          <Input type="number" step="1" value={ny} onChange={(e) => setNy(e.target.value)} placeholder="0" />
        </div>
      </div>
      <div className="space-y-1">
        <Label>Nair (空气层层数)</Label>
        <Input type="number" step="1" value={nair} onChange={(e) => setNair(e.target.value)} placeholder="0" />
      </div>
      <div className="space-y-1">
        <Label>误差精度</Label>
        <Input
          type="number"
          step="any"
          value={precision}
          onChange={(e) => setPrecision(e.target.value)}
          placeholder="误差精度"
        />
      </div>
      <Button 
        onClick={handleDesign} 
        disabled={loading || !name || !dirname} 
        className="w-full"
      >
        {loading ? '设计中...' : '确定'}
      </Button>
    </div>
  )
})

export default ArrayDesign
