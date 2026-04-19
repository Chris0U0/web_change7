import { spawn, spawnSync, exec } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'
import { HammerParams } from './types'

export function isString(x: unknown): x is string {
  return typeof x === 'string'
}

// https://baidu.com?query=123&name=hello
export function parseQuery<T extends Record<string, any>>(query: string): T {
  query = decodeURIComponent(query.trim())
  const [_, queryString] = query.split('?', 2)
  const params = queryString.split('&')
  const result = {} as T
  for (const param of params) {
    const [key, value] = param.split('=')
    ;(result as any)[key] = value
  }

  return result
}

/**
 * 天线阵列单点频
 */
export function readSparFromAntennaArraySingleFreq(
  cwd: string,
): { ok: true; content: string } | { ok: false; error: string } {
  const resultsDir = path.join(cwd, 'Results')
  const cpuTarPath = path.join(resultsDir, 'Cpu_0.tar.gz')
  if (!fs.existsSync(cpuTarPath)) {
    return { ok: false, error: `Cpu_0.tar.gz 不存在: ${cpuTarPath}` }
  }
  const tarResult = spawnSync('tar', ['-zxvf', 'Cpu_0.tar.gz'], {
    cwd: resultsDir,
    encoding: 'utf-8',
  })
  if (tarResult.status !== 0) {
    return { ok: false, error: `解压失败: ${tarResult.stderr || tarResult.error?.message || 'unknown'}` }
  }
  const cpuDir = path.join(resultsDir, 'Cpu_0')
  if (!fs.existsSync(cpuDir)) {
    return { ok: false, error: `解压后 Cpu_0 目录不存在: ${cpuDir}` }
  }
  const files = fs.readdirSync(cpuDir)
  const domainFile = files.find((f) => f.endsWith('.domain'))
  if (!domainFile) {
    return { ok: false, error: `Cpu_0 下未找到 .domain 文件: ${cpuDir}` }
  }
  const name = domainFile.replace(/\.domain$/, '')
  const mergeResult = spawnSync('merge_sol', ['-n', name, '--spar'], {
    cwd: cpuDir,
    encoding: 'utf-8',
  })
  if (mergeResult.status !== 0) {
    return { ok: false, error: `merge_sol 失败: ${mergeResult.stderr || mergeResult.error?.message || 'unknown'}` }
  }
  const sparPath = path.join(cpuDir, `${name}.spar`)
  if (!fs.existsSync(sparPath)) {
    return { ok: false, error: `merge 后未生成 .spar 文件: ${sparPath}` }
  }
  try {
    const content = fs.readFileSync(sparPath, 'utf-8')
    return { ok: true, content }
  } catch (e: any) {
    return { ok: false, error: `读取 .spar 失败: ${e?.message || e}` }
  }
}

interface SpawnParams {
  name: string
  frequency: string | number
  cwd: string
}
export function spawnHduFem({ name, frequency, cwd }: SpawnParams) {
  return spawn('hdfem', ['-n', name, '-f', String(frequency)], {
    cwd,
    env: process.env, // 继承所有环境变量
  })
}

interface SpawnHdfemPsParams {
  name: string
  frequency: string | number
  tolerance: string | number
  cwd: string
  mode: '0' | '2' // -m 参数：0（预处理）或 2（求解）
}

// hdfem_ps 单点频
export function spawnHdfemPs({ name, frequency, tolerance, cwd, mode }: SpawnHdfemPsParams) {
  return spawn('hdfem_ps', [
    '-n', name,
    '-f', String(frequency),
    '-t', String(tolerance),
    '-m', mode
  ], {
    cwd,
    env: process.env, 
    stdio: ['pipe', 'pipe', 'pipe'],
  })
}

// 通过回调函数处理流式输出
export async function runHdfemPsFull(
  { name, frequency, tolerance, cwd }: Omit<SpawnHdfemPsParams, 'mode'>,
  onData: (data: Buffer) => void,
  onError: (error: Error) => void
): Promise<void> {
  return new Promise((resolve, reject) => {
    try {
      const script = `#!/bin/bash
cd "${cwd.replace(/"/g, '\\"')}" || exit 1

echo "[Step 1 -m 0] 开始执行预处理..."
hdfem_ps -n "${name.replace(/"/g, '\\"')}" -f "${String(frequency)}" -t "${String(tolerance)}" -m 0 || exit 1
echo "[Step 1 -m 0] 预处理完成"

# 等待并清理 MPI 资源
# 使用 unset 清除可能残留的 MPI 环境变量
unset PMI_RANK PMI_SIZE PMI_ID PMI_FD PMI_JOBID
unset I_MPI_PMI_LIBRARY I_MPI_HYDRA_BOOTSTRAP
# 确保进程完全退出
wait
sleep 2

echo "[Step 2 -m 2] 开始执行求解..."
# 再次清除环境变量，确保干净的环境
unset PMI_RANK PMI_SIZE PMI_ID PMI_FD PMI_JOBID
hdfem_ps -n "${name.replace(/"/g, '\\"')}" -f "${String(frequency)}" -t "${String(tolerance)}" -m 2 || exit 1
echo "[Step 2 -m 2] 求解完成"
`

      const scriptPath = `/tmp/hdfem_ps_${Date.now()}_${Math.random().toString(36).substring(7)}.sh`
      
      try {
        fs.writeFileSync(scriptPath, script, { mode: 0o755 })
      } catch (writeError: any) {
        const err = new Error(`无法创建脚本文件: ${writeError.message}`)
        onData(Buffer.from(`[ERROR] ${err.message}\n`))
        onError(err)
        reject(err)
        return
      }
      
      const childProcess = spawn('/bin/bash', [scriptPath], {
        cwd: process.cwd(),
        env: process.env,
        stdio: ['ignore', 'pipe', 'pipe'],
      })
      
      let currentStep = '[Step 1 -m 0]'
      let buffer = ''

      const processOutput = (data: Buffer, _isStderr: boolean) => {
        buffer += data.toString()
        const lines = buffer.split('\n')
        buffer = lines.pop() || '' // 保留最后一行（可能不完整）

        for (const line of lines) {
          if (line.includes('[Step 1 -m 0]')) {
            currentStep = '[Step 1 -m 0]'
            onData(Buffer.from(`${line}\n`))
          } else if (line.includes('[Step 2 -m 2]')) {
            currentStep = '[Step 2 -m 2]'
            onData(Buffer.from(`${line}\n`))
          } else if (line.trim()) {
            onData(Buffer.from(`${currentStep} ${line}\n`))
          }
        }
      }
      
      childProcess.stdout.on('data', (data) => {
        processOutput(data, false)
      })
      
      childProcess.stderr.on('data', (data) => {
        processOutput(data, true)
      })
      
      childProcess.on('close', (code) => {
        // 处理剩余的缓冲区内容
        if (buffer.trim()) {
          const lines = buffer.split('\n')
          for (const line of lines) {
            if (line.trim()) {
              onData(Buffer.from(`${currentStep} ${line}\n`))
            }
          }
        }

        try {
          fs.unlinkSync(scriptPath)
        } catch (e) {
          // 忽略删除失败
        }

        if (code !== 0) {
          const errorMsg = `hdfem_ps 执行失败，退出码: ${code}`
          onData(Buffer.from(`[ERROR] ${errorMsg}\n`))
          const error = new Error(errorMsg)
          onError(error)
          reject(error)
          return
        }

        resolve()
      })
      
      childProcess.on('error', (error) => {
        // 处理剩余的缓冲区内容
        if (buffer.trim()) {
          const lines = buffer.split('\n')
          for (const line of lines) {
            if (line.trim()) {
              onData(Buffer.from(`${currentStep} ${line}\n`))
            }
          }
        }
        
        try {
          fs.unlinkSync(scriptPath)
        } catch (e) {
          // 忽略删除失败
        }
        
        const errorMsg = `hdfem_ps 执行错误: ${error.message}`
        onData(Buffer.from(`[ERROR] ${errorMsg}\n`))
        const err = new Error(errorMsg)
        onError(err)
        reject(err)
      })
    } catch (error: any) {
      const errorMsg = `执行过程中发生错误: ${error.message}`
      onData(Buffer.from(`[ERROR] ${errorMsg}\n`))
      const err = new Error(errorMsg)
      onError(err)
      reject(err)
    }
  })
}

// 读取 .grp 文件获取子网格数量（object 划分）
export function readGrpFile(grpFilePath: string): number {
  try {
    const content = fs.readFileSync(grpFilePath, 'utf-8')
    const lines = content.trim().split(/\r?\n/)
    if (lines.length === 0) {
      throw new Error('grp 文件为空')
    }
    const firstLine = lines[0].trim()
    const parts = firstLine.split(/\s+/)
    if (parts.length === 0) {
      throw new Error('grp 文件第一行格式错误')
    }
    const count = parseInt(parts[parts.length - 1], 10)
    if (isNaN(count)) {
      throw new Error('无法从 grp 文件读取子网格数量')
    }
    return count
  } catch (error) {
    throw new Error(`读取 grp 文件失败: ${error}`)
  }
}

// 执行 HAMMER 命令
export function spawnHammer(
  params: HammerParams,
  cwd: string,
): Promise<void> {
  return new Promise((resolve, reject) => {
    const { name, type, metisCount, gridX, gridY, gridZ, axisParams } = params
    const blockName = `${name}_block0`
    let args: string[] = [blockName]

    switch (type) {
      case 'object':
        args.push('object')
        break
      case 'metis':
        if (!metisCount) {
          reject(new Error('METIS 划分需要指定数量'))
          return
        }
        args.push(String(metisCount))
        break
      case 'grid':
        if (!gridX || !gridY || !gridZ) {
          reject(new Error('grid 划分需要指定 x, y, z 三个数字'))
          return
        }
        args.push('grid', String(gridX), String(gridY), String(gridZ))
        break
      case 'axis':
        if (!axisParams || axisParams.length === 0) {
          reject(new Error('axis 划分需要指定至少一个坐标轴参数'))
          return
        }
        args.push('axis')
        for (const axisParam of axisParams) {
          args.push(
            axisParam.axis,
            String(axisParam.count),
            ...axisParam.positions.map(String),
          )
        }
        break
    }

    // 打印命令执行信息
    const command = `HAMMER ${args.join(' ')}`
    console.log('='.repeat(60))
    console.log('执行 HAMMER 命令:')
    console.log(`  工作目录: ${cwd}`)
    console.log(`  命令: ${command}`)
    console.log(`  完整命令: cd ${cwd} && ${command}`)
    console.log('='.repeat(60))

    const childProcess = spawn('HAMMER', args, {
      cwd,
      stdio: 'inherit',
      env: process.env, // 继承所有环境变量
    })

    childProcess.on('close', (code) => {
      // 检查是否生成了 partition 文件来判断是否真正成功
      // HAMMER 可能因为警告返回非零退出码，但实际划分成功
      const files = fs.readdirSync(cwd)
      const partitionPattern = new RegExp(`^${blockName}_partition\\d+\\.`)
      const partitionFiles = files.filter((file) => partitionPattern.test(file))

      console.log(`HAMMER 执行完成，退出码: ${code}`)
      console.log(`工作目录中的文件总数: ${files.length}`)
      console.log(`找到的 partition 文件: ${partitionFiles.join(', ')}`)

      if (partitionFiles.length > 0) {
        console.log(
          `HAMMER 命令执行成功 (退出码: ${code}, 已生成 ${partitionFiles.length} 个 partition 文件)`,
        )
        resolve()
      } else if (code === 0) {
        console.log(`HAMMER 命令执行成功 (退出码: ${code})`)
        resolve()
      } else {
        const errorMsg = `HAMMER 命令执行失败，退出码: ${code}\n工作目录: ${cwd}\n命令: ${command}\n未找到 partition 文件\n目录中的文件: ${files.slice(0, 10).join(', ')}...`
        console.error(errorMsg)
        reject(new Error(errorMsg))
      }
    })

    childProcess.on('error', (error) => {
      const errorMsg = `HAMMER 命令执行错误: ${error.message}\n工作目录: ${cwd}\n命令: ${command}`
      console.error(errorMsg)
      reject(new Error(errorMsg))
    })
  })
}

// 移动 partition 文件到子文件夹
// cwd 应该是 code/test/{仿真文件name}，例如 code/test/patch
// 子文件夹结构：code/test/{仿真文件name}/partitions/partition{编号}/ 包含所有子网格文件
// 返回实际移动的 partition 数量和文件夹路径
export function movePartitionFiles(
  cwd: string, // code/test/{仿真文件name}
  name: string,
  partitionCount: number, // 预期的数量，但会根据实际文件调整
): { partitionDir: string; actualCount: number; partitionGroupDir: string } {
  const blockName = `${name}_block0`
  // 创建 partitions 目录：code/test/{仿真文件name}/partitions
  const partitionDir = path.join(cwd, 'partitions')

  // 创建 partitions 目录
  if (!fs.existsSync(partitionDir)) {
    fs.mkdirSync(partitionDir, { recursive: true })
  }

  // 找到下一个可用的 partition 编号
  let partitionGroupIndex = 0
  while (fs.existsSync(path.join(partitionDir, `partition${partitionGroupIndex}`))) {
    partitionGroupIndex++
  }

  // 创建本次划分的文件夹：partitions/partition{编号}/
  const partitionGroupDir = path.join(partitionDir, `partition${partitionGroupIndex}`)
  fs.mkdirSync(partitionGroupDir, { recursive: true })
  console.log(`创建本次划分文件夹: ${partitionGroupDir}`)

  // 首先扫描所有 partition 文件，确定实际的 partition 索引
  const files = fs.readdirSync(cwd)
  console.log(`开始扫描 partition 文件，工作目录: ${cwd}`)
  console.log(`目录中的文件总数: ${files.length}`)
  console.log(`查找模式: ${blockName}_partition(数字).(扩展名)`)

  const partitionIndexSet = new Set<number>()
  const partitionPattern = new RegExp(`^${blockName}_partition(\\d+)\\.(.+)$`)

  files.forEach((file) => {
    const match = file.match(partitionPattern)
    if (match) {
      const index = parseInt(match[1], 10)
      const ext = match[2]
      console.log(`  匹配到文件: ${file} -> partition${index}.${ext}`)
      partitionIndexSet.add(index)
    }
  })

  // 将 Set 转换为排序后的数组
  const partitionIndexes = Array.from(partitionIndexSet).sort((a, b) => a - b)
  const actualCount = partitionIndexes.length

  console.log(
    `找到 ${actualCount} 个 partition，索引: ${partitionIndexes.join(', ')}`,
  )

  if (actualCount === 0) {
    console.warn(`警告: 未找到任何 partition 文件！`)
    console.warn(`目录中的文件列表: ${files.slice(0, 20).join(', ')}`)
    return { partitionDir, actualCount: 0, partitionGroupDir }
  }

  // 将所有 partition 文件移动到本次划分的文件夹中
  // 最终路径：code/test/{仿真文件name}/partitions/partition{编号}/{所有子网格文件}
  let totalMoved = 0
  for (const index of partitionIndexes) {
    // 查找所有匹配的 partition 文件
    // HAMMER 生成的文件格式：{name}_block0_partition{数字编号}.{扩展名}
    const partitionFilePattern = new RegExp(
      `^${blockName}_partition${index}\\.(.+)$`,
    )

    for (const file of files) {
      const match = file.match(partitionFilePattern)
      if (match) {
        const sourcePath = path.join(cwd, file)
        const destPath = path.join(partitionGroupDir, file)
        
        // 检查源文件是否存在
        if (!fs.existsSync(sourcePath)) {
          console.warn(`警告: 源文件不存在: ${sourcePath}`)
          continue
        }
        
        console.log(`移动文件: ${file} -> ${path.relative(cwd, destPath)}`)
        fs.renameSync(sourcePath, destPath)
        totalMoved++
      }
    }
  }
  console.log(`本次划分共移动了 ${totalMoved} 个文件到 ${partitionGroupDir}`)

  return { partitionDir, actualCount, partitionGroupDir }
}

// 解析 .node 文件并计算坐标范围
export function parseNodeFileBounds(nodeFilePath: string): {
  xMin: number
  xMax: number
  yMin: number
  yMax: number
  zMin: number
  zMax: number
} {
  try {
    const content = fs.readFileSync(nodeFilePath, 'utf-8')
    const lines = content.trim().split(/\r?\n/)
    
    if (lines.length < 4) {
      throw new Error('node 文件格式错误：行数不足')
    }
    
    // 跳过前两行，从第3行（索引2）开始
    // 每两行为一组：奇数索引行（3, 5, 7, ...）是用不到的信息，跳过
    // 偶数索引行（4, 6, 8, ...）是 xyz 坐标，需要解析
    let xMin = Infinity
    let xMax = -Infinity
    let yMin = Infinity
    let yMax = -Infinity
    let zMin = Infinity
    let zMax = -Infinity
    
    // 从索引2开始（第3行），每两行处理一次坐标
    for (let i = 2; i < lines.length; i += 2) {
      // i 是奇数索引行（用不到的信息），i+1 是偶数索引行（xyz坐标）
      if (i + 1 >= lines.length) break // 确保有下一行
      
      const coordLine = lines[i + 1].trim()
      if (!coordLine) continue // 跳过空行
      
      // 解析坐标行，使用空白字符分割
      const parts = coordLine.split(/\s+/).filter(p => p.length > 0)
      if (parts.length < 3) continue // 至少需要 x y z
      
      // 坐标行格式可能是：空格开头，然后是 x y z
      // 例如：" 	 2.389268187598439e+01 -3.608561139475847e+01 7.940000000000005e-01"
      // 需要找到前三个有效的数字
      const coords: number[] = []
      for (const part of parts) {
        const num = parseFloat(part)
        if (!isNaN(num)) {
          coords.push(num)
          if (coords.length >= 3) break
        }
      }
      
      if (coords.length < 3) continue
      
      const x = coords[0]
      const y = coords[1]
      const z = coords[2]
      
      xMin = Math.min(xMin, x)
      xMax = Math.max(xMax, x)
      yMin = Math.min(yMin, y)
      yMax = Math.max(yMax, y)
      zMin = Math.min(zMin, z)
      zMax = Math.max(zMax, z)
    }
    
    if (
      xMin === Infinity ||
      xMax === -Infinity ||
      yMin === Infinity ||
      yMax === -Infinity ||
      zMin === Infinity ||
      zMax === -Infinity
    ) {
      throw new Error('无法从 node 文件解析出有效的坐标')
    }
    
    return { xMin, xMax, yMin, yMax, zMin, zMax }
  } catch (error) {
    throw new Error(`解析 node 文件失败: ${error}`)
  }
}

