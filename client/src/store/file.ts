import { createStore } from '@plumbiu/react-store'

export interface FileData {
  node: string
  tetra: string
  name: string
  bc: string
  bcmap: string
}

export interface PartitionData {
  node: string
  tetra: string
  bcmap: string
}

export interface PartitionsData {
  partitions: PartitionData[]
}

export interface DomainInfo {
  id: number
  blockId: number
  dx: number
  dy: number
  dz: number
  phi: number
  theta: number
  psi: number
}

export interface AntennaArrayData {
  name: string
  n: number // nxn 阵列的 n
  domains: DomainInfo[]
  block0: {
    node: string
    tetra: string
    bc: string
    bcmap: string
  }
  block1?: {
    node: string
    tetra: string
    bc: string
    bcmap: string
  }
  block2?: {
    node: string
    tetra: string
    bc: string
    bcmap: string
  }
  block3: {
    node: string
    tetra: string
    bc: string
    bcmap: string
  }
  block4?: {
    node: string
    tetra: string
    bc: string
    bcmap: string
  }
  block5?: {
    node: string
    tetra: string
    bc: string
    bcmap: string
  }
  block6?: {
    node: string
    tetra: string
    bc: string
    bcmap: string
  }
  block7?: {
    node: string
    tetra: string
    bc: string
    bcmap: string
  }
  block8?: {
    node: string
    tetra: string
    bc: string
    bcmap: string
  }
}

function getBasename(name: string): string {
  return name.split('.')[0]
}

export interface FileStore {
  name: string
  content: string
}
type Params = string | undefined

export interface CoordinateBounds {
  xMin: number
  xMax: number
  yMin: number
  yMax: number
  zMin: number
  zMax: number
}

const useFileStore = createStore({
  node: undefined as Params,
  tetra: undefined as Params,
  bc: undefined as Params,
  bcmap: undefined as Params,
  name: undefined as Params,
  partitions: undefined as PartitionsData | undefined,
  antennaArray: undefined as AntennaArrayData | undefined,
  coordinateBounds: undefined as CoordinateBounds | undefined,
  renderCompleted: false,
  renderDuration: 0,
  dataHandleDuration: 0,
  analysisDuration: 0,
  setFile(files: FileStore[] | null): boolean | { success: boolean; isAntennaArray: boolean } {
    // 返回类型：false 表示失败，true 表示成功（非天线阵列），{ success: true, isAntennaArray: true } 表示天线阵列
    
    // 清理旧的状态，避免界面卡死
    this.$set({
      antennaArray: undefined,
      partitions: undefined,
      node: '',
      tetra: '',
      bc: '',
      bcmap: '',
      name: '',
    })
    
    // 清理 window 对象中的旧数据
    if ((window as any).antennaArrayFaceData) {
      delete (window as any).antennaArrayFaceData
    }
    
    if (files == null) {
      return false
    }
    
    // 检测是否是天线阵列格式
    const dirNames = new Set<string>()
    const blockFolders = new Set<string>()
    let domainContent = ''
    let domainName = ''
    let mainDirName = ''
    
    // 收集所有文件夹名和block文件夹
    files.forEach(({ name }) => {
      const parts = name.split('/')
      if (parts.length > 0) {
        const dirName = parts[0]
        dirNames.add(dirName)
        
        // 检测 Block 文件夹
        if (parts.length > 1) {
          const blockMatch = parts[1]?.match(/^Block(\d+)$/)
          if (blockMatch) {
            blockFolders.add(parts[1])
            // 如果找到block文件夹，记录主文件夹名
            if (!mainDirName) {
              mainDirName = dirName
            }
          }
        }
        
        // 检测 .domain 文件
        if (parts[parts.length - 1].endsWith('.domain')) {
          const foundDomainName = getBasename(parts[parts.length - 1])
          if (!domainName) {
            domainName = foundDomainName
            // 如果找到domain文件，记录主文件夹名
            if (!mainDirName) {
              mainDirName = dirName
            }
          }
        }
      }
    })
    
    const hasBlock0 = blockFolders.has('Block0')
    const hasOtherBlocks = Array.from(blockFolders).some(b => b !== 'Block0')
    const finalIsAntennaArray = hasBlock0 && hasOtherBlocks && mainDirName !== ''
    
    if (finalIsAntennaArray) {
      // 处理天线阵列数据
      const arrayName = mainDirName
      
      // 尝试从文件夹名提取baseName
      let baseName = arrayName
      let n: number | undefined = undefined
      
      const match = arrayName.match(/^(.+)_(\d+)x(\d+)$/)
      if (match) {
        baseName = match[1]
        const n1 = parseInt(match[2], 10)
        const n2 = parseInt(match[3], 10)
        if (n1 === n2) {
          n = n1
        }
      }
      
      const blockDataMap: Record<number, { node?: string; tetra?: string; bc?: string; bcmap?: string }> = {}
      
      files.forEach(({ name, content }) => {
        const parts = name.split('/')

        let blockFolder: string | null = null
        let fileName: string | null = null
        
        // 检查是否包含主目录名
        if (parts.length > 2 && parts[0] === arrayName) {
          blockFolder = parts[1]
          fileName = parts[parts.length - 1]
        } else if (parts.length >= 2) {
          for (let i = 0; i < parts.length - 1; i++) {
            const blockMatch = parts[i]?.match(/^Block(\d+)$/)
            if (blockMatch) {
              blockFolder = parts[i]
              fileName = parts[parts.length - 1]
              break
            }
          }
        }
        
        if (blockFolder && fileName) {
          // 匹配任意编号的Block
          const blockMatch = blockFolder.match(/^Block(\d+)$/)
          if (blockMatch) {
            const blockId = parseInt(blockMatch[1], 10)
            if (!blockDataMap[blockId]) {
              blockDataMap[blockId] = {}
            }
            const blockData = blockDataMap[blockId]
            
            if (fileName.endsWith('.node')) blockData.node = content
            else if (fileName.endsWith('.tetra')) blockData.tetra = content
            else if (fileName.endsWith('.bc')) blockData.bc = content
            else if (fileName.endsWith('.bcmap')) blockData.bcmap = content
          }
        }
        
        if (name.endsWith('.domain')) {
          const domainFileName = parts[parts.length - 1]
          const domainBaseName = getBasename(domainFileName)
          
          if (parts.length === 2 && parts[0] === arrayName) {
            if (domainFileName === `${baseName}.domain` || domainFileName === `${arrayName}.domain`) {
              domainContent = content
              domainName = domainBaseName
            } else if (!domainContent) {
              domainContent = content
              domainName = domainBaseName
              if (domainBaseName !== arrayName && !match) {
                baseName = domainBaseName
              }
            }
          }
        }
      })
      
      if (!blockDataMap[0]?.node || !blockDataMap[0]?.tetra || !blockDataMap[0]?.bc || !blockDataMap[0]?.bcmap ||
          !domainContent) {
        return false
      }
      
      // 读取比例尺（从block0的node文件第一行）
      const block0NodeLines = blockDataMap[0].node!.trim().split(/\r?\n|\r|\n/)
      const actualScale = parseFloat(block0NodeLines[0]?.trim() || '0.001')
      const standardScale = 0.001 // 标准比例尺：1mm
      const scaleFactor = actualScale / standardScale // 转换比例：将实际单位转换为mm
      
      // 解析 .domain 文件
      const domains: DomainInfo[] = []
      const lines = domainContent.trim().split(/\r?\n|\r/)
      const totalDomains = parseInt(lines[0]?.trim() || '0', 10)
      
      // 从domain文件中统计实际使用的block，用于确定nxn
      const usedBlockIds = new Set<number>()
      
      for (let i = 1; i < lines.length && domains.length < totalDomains; i++) {
        const line = lines[i].trim()
        if (!line) {
          continue
        }
        
        // 使用制表符或空格分割
        const parts = line.split(/\s+/).filter(p => p.length > 0)
        if (parts.length < 13) {
          continue
        }
        
        const id = parseInt(parts[0], 10)
        const blockId = parseInt(parts[1], 10)
        usedBlockIds.add(blockId)
        
        const dx = parseFloat(parts[4] || '0') * scaleFactor
        const dy = parseFloat(parts[5] || '0') * scaleFactor
        const dz = parseFloat(parts[6] || '0') * scaleFactor
        
        const phi = parseFloat(parts[10] || '0')
        const theta = parseFloat(parts[11] || '0')
        const psi = parseFloat(parts[12] || '0')
        
        domains.push({ id, blockId, dx, dy, dz, phi, theta, psi })
      }
      
      if (domains.length === 0) return false
      
      if (n === undefined) {

        const domainCount = domains.length
        const estimatedN = Math.round(Math.sqrt(domainCount))
        n = estimatedN
      }
      
      // 构建antennaArray对象，包含所有存在的block数据
      const antennaArrayData: any = {
        name: baseName,
        n: n || 0,
        domains,
      }
      
      for (const blockId of Object.keys(blockDataMap).map(Number).sort((a, b) => a - b)) {
        const blockData = blockDataMap[blockId]
        if (blockData?.node && blockData?.tetra && blockData?.bc && blockData?.bcmap) {
          antennaArrayData[`block${blockId}`] = {
            node: blockData.node,
            tetra: blockData.tetra,
            bc: blockData.bc,
            bcmap: blockData.bcmap,
          }
        }
      }
      
      this.$set({
        antennaArray: antennaArrayData,
        partitions: undefined,
        name: baseName,
      })
      return { success: true, isAntennaArray: true }
    }
    
    const fileData: FileData = {
      node: '',
      tetra: '',
      name: '',
      bc: '',
      bcmap: '',
    }

    const partitionMap = new Map<
      number,
      { node?: string; tetra?: string; bcmap?: string }
    >()


    files.forEach(({ name, content }) => {
      // 从完整路径中提取文件名（支持子文件夹中的文件，如 partition_xxx/file.node）
      const fileName = name.includes('/') ? name.split('/').pop()! : name

      // 检查是否是 partition 文件
      // HAMMER 生成的文件格式：{name}_block0_partition{数字编号}.{任意后缀}
      // 根据 block0_partition{数字} 来判断子网格，支持所有文件类型
      const partitionMatch = fileName.match(/_block0_partition(\d+)\.([^.]+)$/)
      if (partitionMatch) {
        const index = parseInt(partitionMatch[1], 10)
        const fileExtension = partitionMatch[2].toLowerCase()
        
        if (!partitionMap.has(index)) {
          partitionMap.set(index, {})
        }
        const partition = partitionMap.get(index)!
        // 只处理需要的文件类型：node, tetra, bcmap
        if (fileExtension === 'node') {
          partition.node = content
        } else if (fileExtension === 'tetra') {
          partition.tetra = content
        } else if (fileExtension === 'bcmap') {
          partition.bcmap = content
        }
        // 其他文件类型（如 .sld, .prop 等）忽略，不影响计数
      } else if (
        fileName.endsWith('node') &&
        !fileName.includes('block0_partition')
      ) {
        fileData.node = content
      } else if (
        fileName.endsWith('tetra') &&
        !fileName.includes('block0_partition')
      ) {
        fileData.tetra = content
      } else if (fileName.endsWith('bc')) {
        fileData.bc = content
      } else if (
        fileName.endsWith('bcmap') &&
        !fileName.includes('block0_partition')
      ) {
        fileData.bcmap = content
      } else if (fileName.endsWith('domain')) {
        fileData.name = getBasename(fileName)
      }
    })

    // 如果有 partitions，优先使用 partitions
    if (partitionMap.size > 0) {
      const partitions: PartitionData[] = []
      // 获取所有索引并排序
      const sortedIndexes = Array.from(partitionMap.keys()).sort((a, b) => a - b)
      
      for (const index of sortedIndexes) {
        const partition = partitionMap.get(index)
        
        if (partition && partition.node && partition.tetra && partition.bcmap) {
          partitions.push({
            node: partition.node,
            tetra: partition.tetra,
            bcmap: partition.bcmap,
          })
        }
      }
      
      if (partitions.length > 0) {
        this.$set({
          partitions: { partitions },
          name: fileData.name || this.name,
          antennaArray: undefined,
        })
        return true // 保持向后兼容，返回 boolean
      }
    }

    // 否则使用原始网格
    if (fileData.node && fileData.tetra && fileData.bc && fileData.bcmap) {
      this.$set({ ...fileData, partitions: undefined, antennaArray: undefined })
      return true // 保持向后兼容，返回 boolean
    } else {
      return false
    }
  },
  setRenderCompleted(renderCompleted: boolean) {
    this.$set({ renderCompleted })
  },
  setRenderDuration(renderDuration: number) {
    this.$set({ renderDuration })
  },
  setDataHandleDuration(dataHandleDuration: number) {
    this.$set({ dataHandleDuration })
  },
  setAnalysisDuration(analysisDuration: number) {
    this.$set({ analysisDuration })
  },
  setCoordinateBounds(bounds: CoordinateBounds | undefined) {
    this.$set({ coordinateBounds: bounds })
  },
})

export default useFileStore
