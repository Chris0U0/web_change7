import { memo, useEffect } from 'react'
import { toast } from 'sonner'
import useFileStore, { FileStore } from '@/store/file'
import { Button } from './ui/button'
import { useSimulationParamsStore } from '@/store/simulation'
import { buildUrl } from '@/lib/utils'

const DirectoryPicker = memo(() => {
  const setFile = useFileStore('setFile')
  const setDirname = useSimulationParamsStore('setDirname')
  const setName = useSimulationParamsStore('setName')
  const domainName = useFileStore('name')
  const antennaArray = useFileStore('antennaArray')
  const setCoordinateBounds = useFileStore('setCoordinateBounds')
  const setAnalysisDuration = useFileStore('setAnalysisDuration')

  // 目录名有时为 name_nxn（如 patch_3x3），但真实工程名/域名文件为 name（如 patch.domain）
  const normalizeProjectName = (raw: string) => raw.replace(/_\d+x\d+$/, '')

  useEffect(() => {
    if (domainName) {
      setName(normalizeProjectName(domainName))
    }
  }, [domainName])

  async function getAllFiles(
    dirHandle: FileSystemDirectoryHandle,
    path = '',
  ): Promise<FileStore[]> {
    const files: FileStore[] = []
    for await (const entry of dirHandle.values()) {
      if (entry.kind === 'file') {
        const file = await entry.getFile()
        const content = await file.text()
        files.push({
          name: path ? `${path}/${entry.name}` : entry.name,
          content,
        })
      } else if (entry.kind === 'directory') {
        // 递归读取子文件夹
        const newPath = path ? `${path}/${entry.name}` : entry.name
        const subFiles = await getAllFiles(entry, newPath)
        files.push(...subFiles)
      }
    }
    return files
  }

  async function processDirectoryFiles(files: FileStore[], dirname: string) {
    // 记录分析开始时间
    const analysisStartTime = Date.now()
    
    const result = setFile(files)
    
    // 记录分析结束时间并设置
    const analysisEndTime = Date.now()
    const analysisDuration = analysisEndTime - analysisStartTime
    setAnalysisDuration(analysisDuration)
    
    if (result === false) {
      toast.error('文件格式错误')
      return
    }
    
    // 检查文件夹名是否是天线阵列格式（name_nxn）
    const isAntennaArrayFormat = /_\d+x\d+$/.test(dirname)
    
    // 检查是否是天线阵列格式，如果是则跳过坐标范围API调用
    const isAntennaArray = typeof result === 'object' && result.isAntennaArray === true
    
    // 如果检测到天线阵列格式（从文件夹名或返回值），跳过API调用
    if (isAntennaArray || isAntennaArrayFormat) {
      return
    }
    
    // 如果不是天线阵列，才调用坐标范围API
    setTimeout(() => {
      const nameToUse = domainName || dirname
      if (nameToUse && !/_\d+x\d+/.test(nameToUse)) {
        try {
          const queryUrl = buildUrl({
            url: 'http://localhost:3000/get-node-bounds',
            params: { name: nameToUse, dirname },
          })
          fetch(queryUrl)
            .then(response => {
              if (response.ok) {
                return response.json()
              }
              if (response.status !== 400) {
                console.warn(`获取坐标范围失败: HTTP ${response.status}`)
              }
            })
            .then(result => {
              if (result && result.success) {
                setCoordinateBounds(result.bounds)
              }
            })
            .catch(error => {
              console.warn('获取坐标范围失败:', error)
            })
        } catch (error) {
          console.warn('获取坐标范围失败:', error)
        }
      }
    }, 100)
  }

  async function showDir() {
    try {
      // 检查 showDirectoryPicker 是否可用（需要 HTTPS 或 localhost）
      if (typeof window.showDirectoryPicker === 'function') {
        // 使用 File System Access API
        const handler = await window.showDirectoryPicker()
        const dirname = handler.name
        setDirname(dirname)
        // 统一设置 project name，保证后端能找到 {name}.domain
        setName(normalizeProjectName(dirname))
        
        if (handler.kind === 'directory') {
          const store = await getAllFiles(handler, dirname)
          await processDirectoryFiles(store, dirname)
        }
      } else {
        // 降级方案：使用传统的文件选择器
        toast.info('当前环境不支持目录选择器，请使用文件选择器选择文件夹中的所有文件')
        
        // 创建隐藏的文件输入元素
        const input = document.createElement('input')
        input.type = 'file'
        input.multiple = true
        input.webkitdirectory = true  // 允许选择目录
        
        input.onchange = async (e: Event) => {
          const target = e.target as HTMLInputElement
          const files = target.files
          if (!files || files.length === 0) return
          
          // 从第一个文件的路径提取目录名
          const firstFile = files[0]
          const webkitPath = (firstFile as any).webkitRelativePath || firstFile.name
          
          const pathParts = webkitPath.split('/')
          let dirname = ''
          
          // 检查路径格式
          if (pathParts.length > 1 && /^Block[0-8]$/.test(pathParts[0])) {
            const dirnameSet = new Set<string>()
            for (let i = 0; i < files.length; i++) {
              const file = files[i]
              const filePath = (file as any).webkitRelativePath || file.name
              const parts = filePath.split('/')
              for (const part of parts) {
                if (/_\d+x\d+$/.test(part)) {
                  dirnameSet.add(part)
                }
              }
            }
            if (dirnameSet.size > 0) {
              dirname = Array.from(dirnameSet)[0]
            } else {
              for (let i = 0; i < files.length; i++) {
                const file = files[i]
                const filePath = (file as any).webkitRelativePath || file.name
                const parts = filePath.split('/')
                const blockIndex = parts.findIndex(p => /^Block[0-8]$/.test(p))
                if (blockIndex > 0) {
                  dirname = parts[blockIndex - 1]
                  break
                }
              }
              if (!dirname) {
                dirname = pathParts[0]
              }
            }
          } else {
            dirname = pathParts[0]
          }
          
          setDirname(dirname)
          setName(normalizeProjectName(dirname))
          
          const fileStore: FileStore[] = []
          for (let i = 0; i < files.length; i++) {
            const file = files[i]
            const content = await file.text()
            let relativePath = (file as any).webkitRelativePath || file.name
            
            if (!relativePath.startsWith(dirname + '/')) {
              relativePath = dirname + '/' + relativePath
            }
            
            fileStore.push({
              name: relativePath,
              content,
            })
          }
          
          await processDirectoryFiles(fileStore, dirname)
        }
        
        input.click()
      }
    } catch (error: any) {
      if (error.name === 'AbortError') {
        // 用户取消选择，不显示错误
        return
      }
      toast.error(error.message || '选择文件夹失败')
    }
  }
  return (
    <>
      <Button variant="outline" size="sm" onClick={showDir}>
        导入工程文件夹
      </Button>
      {/* <Input type="file" multiple /> */}
    </>
  )
})

export default DirectoryPicker
