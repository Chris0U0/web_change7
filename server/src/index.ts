import path from 'node:path'
import http from 'node:http'
import fs from 'node:fs'
import os from 'node:os'
import { spawn } from 'node:child_process'
import {
  isString,
  parseQuery,
  spawnHduFem,
  spawnHammer,
  readGrpFile,
  movePartitionFiles,
  parseNodeFileBounds,
  runHdfemPsFull,
  readSparFromAntennaArraySingleFreq,
} from './utils'
import { PlotParams, SimulationParams, HammerParams, HdfemPsParams } from './types'
import { frequencySweep } from './frequency-sweep'
import { hdfemPsFrequencySweep } from './hdfem-ps-frequency-sweep'

const ExecApiUrlPrefix = '/exec'

const PlotApiUrlPrefix = '/plot'

const HammerApiUrlPrefix = '/hammer'

const ReadPartitionApiUrlPrefix = '/read-partition'

const ReadProjectFilesApiUrlPrefix = '/read-project-files'

const GetNodeBoundsApiUrlPrefix = '/get-node-bounds'

const GenerateArrayApiUrlPrefix = '/generate-array'

const ReadSparApiUrlPrefix = '/read-spar'
const N2fFrequenciesApiUrlPrefix = '/n2f-frequencies'
const RunN2fApiUrlPrefix = '/run-n2f'
const ReadN2fApApiUrlPrefix = '/read-n2f-ap'

const SldMeshViewApiUrlPrefix = '/sld-mesh-view'
const SldMeshBundleApiUrlPrefix = '/sld-mesh-bundle'

type BundleInfo = { dir: string; createdAt: number }
const sldMeshBundles = new Map<string, BundleInfo>()

function readDirectoryFilesRecursive(
  rootDir: string,
  relativeDir = '',
): Array<{ name: string; content: string }> {
  const files: Array<{ name: string; content: string }> = []
  const entries = fs.readdirSync(rootDir, { withFileTypes: true })

  for (const entry of entries) {
    const absPath = path.join(rootDir, entry.name)
    const relPath = path.posix.join(relativeDir, entry.name)

    if (entry.isDirectory()) {
      files.push(...readDirectoryFilesRecursive(absPath, relPath))
      continue
    }

    if (!entry.isFile()) {
      continue
    }

    files.push({
      name: relPath,
      content: fs.readFileSync(absPath, 'utf-8'),
    })
  }

  return files
}

function parseSweepFrequencies(sparContent: string): number[] {
  const lines = sparContent.split(/\r?\n/)
  const frequencies: number[] = []
  let i = 0
  while (i < lines.length) {
    const line = lines[i]?.trim()
    if (!line) {
      i += 1
      continue
    }
    const parts = line.split(/\s+/)
    if (parts.length < 2) {
      i += 1
      continue
    }
    const frequency = Number(parts[0])
    const domainCount = Number(parts[1])
    if (Number.isNaN(frequency) || Number.isNaN(domainCount)) {
      i += 1
      continue
    }
    frequencies.push(frequency)
    i += 1 + Math.max(0, domainCount)
  }
  return frequencies
}

function guessMime(filePath: string): string {
  const ext = path.extname(filePath).toLowerCase()
  if (ext === '.html') return 'text/html; charset=utf-8'
  if (ext === '.js') return 'text/javascript; charset=utf-8'
  if (ext === '.json') return 'application/json; charset=utf-8'
  if (ext === '.css') return 'text/css; charset=utf-8'
  if (ext === '.txt') return 'text/plain; charset=utf-8'
  return 'application/octet-stream'
}

function cleanupOldBundles(maxAgeMs = 30 * 60 * 1000) {
  const now = Date.now()
  for (const [token, info] of sldMeshBundles.entries()) {
    if (now - info.createdAt > maxAgeMs) {
      sldMeshBundles.delete(token)
      try {
        if (fs.existsSync(info.dir)) fs.rmSync(info.dir, { recursive: true, force: true })
      } catch (_) {
        // ignore cleanup errors
      }
    }
  }
}

// 方法枚举（与前端保持一致）
const MethodEnum = {
  direct: '0',
  iterate: '1',
} as const


const app = http.createServer(async (req, res) => {
  console.log('req.url', req.url)
  try {
    res.setHeader('Access-Control-Allow-Origin', '*')
    res.setHeader(
      'Access-Control-Allow-Headers',
      'X-Requested-With,Content-Type',
    )
    res.setHeader('Access-Control-Allow-Methods', 'PUT,POST,GET,DELETE,OPTIONS')
    const url = req.url!
    const testFilePath = path.resolve(process.cwd(), '../../test')

    if (url.startsWith(SldMeshBundleApiUrlPrefix)) {
      // 静态提供脚本导出的 bundle 目录（index.html + *.js + meta等）
      try {
        cleanupOldBundles()
        const u = new URL(url, 'http://localhost')
        const parts = u.pathname.split('/').filter(Boolean) // ['sld-mesh-bundle', token, ...file]
        const token = parts[1]
        const rel = decodeURIComponent(parts.slice(2).join('/') || 'index.html')
        if (!token || rel.includes('..') || rel.startsWith('/')) {
          res.statusCode = 400
          res.end('bad bundle path')
          return
        }
        const info = sldMeshBundles.get(token)
        if (!info) {
          res.statusCode = 404
          res.end('bundle not found')
          return
        }
        const abs = path.join(info.dir, rel)
        if (!abs.startsWith(path.resolve(info.dir))) {
          res.statusCode = 400
          res.end('bad path')
          return
        }
        if (!fs.existsSync(abs) || !fs.statSync(abs).isFile()) {
          res.statusCode = 404
          res.end('file not found')
          return
        }
        res.setHeader('Content-Type', guessMime(abs))
        res.end(fs.readFileSync(abs))
        return
      } catch (e: any) {
        res.statusCode = 500
        res.end(e?.message || 'bundle serve error')
        return
      }
    }

    if (url.startsWith(ExecApiUrlPrefix)) {
      const simulationParams = parseQuery<SimulationParams & { method?: string }>(url)
      simulationParams.frequencyStart = +simulationParams.frequencyStart
      simulationParams.frequencyEnd = +simulationParams.frequencyEnd
      simulationParams.step = +simulationParams.step
      simulationParams.deviation = +simulationParams.deviation
      const { name, frequencyStart, frequencyEnd, dirname, step, method, deviation } =
        simulationParams
      res.setHeader('Content-Type', 'text/plain')
      res.setHeader('Transfer-Encoding', 'chunked')
      if (!isString(dirname)) {
        res.statusCode = 400
        res.end('dirname is required')
        return
      }
      
      // 验证必要参数
      if (!name || !frequencyStart || !deviation) {
        res.statusCode = 400
        res.end('缺少必要参数: name, frequencyStart, deviation 都是必需的')
        return
      }
      
      const cwd = path.resolve(testFilePath, dirname)

      // 判断模式
      const isAntennaArrayMode = /_\d+x\d+$/.test(dirname)
      
      if (isAntennaArrayMode) {
        // hdfem_ps
        const tolerance = String(deviation)
        
        if (frequencyEnd) {
          // 扫频模式
          const numThreads = parseInt(process.env.HDFEM_PS_THREADS || '4', 10)
          hdfemPsFrequencySweep({
            name,
            dirname,
            cwd,
            frequencyStart,
            frequencyEnd,
            step: step || 100,
            tolerance: +tolerance,
            numThreads,
            res,
          })
        } else {
          // 单点频模式：先运行 -m 0，再运行 -m 2
          runHdfemPsFull(
            { name, frequency: String(frequencyStart), tolerance, cwd },
            (data) => res.write(data),
            (error) => {
              res.statusCode = 400
              res.end(error.message)
            }
          )
            .then(() => {
              res.end()
            })
            .catch(() => {
              // 错误已在 runHdfemPsFull 中处理
            })
        }
      } else {
        // hdfem
        if (frequencyEnd) {
          frequencySweep(Object.assign(simulationParams, { cwd, res, step }))
        } else {
          const process = spawnHduFem({ name, frequency: frequencyStart, cwd })
          process.stdout.on('data', (data) => res.write(data))
          process.stdout.on('end', () => res.end())
          const errorHandler = (data: Error) => {
            res.statusCode = 400
            res.end(data)
          }
          process.stdout.on('error', errorHandler)
          process.stderr.on('data', errorHandler)
        }
      }
    } else if (url.startsWith(PlotApiUrlPrefix)) {
      // 绘图数据
      const params = parseQuery<PlotParams>(url)
      const { name } = params
      const cwd = path.resolve(testFilePath, name)
    } else if (url.startsWith(HammerApiUrlPrefix)) {
      // HAMMER 命令执行
      res.setHeader('Content-Type', 'application/json')
      try {
        const params = parseQuery<{
          name: string
          dirname: string
          type: string
          metisCount?: string
          gridX?: string
          gridY?: string
          gridZ?: string
          axisParams?: string
        }>(url)

        const { name, dirname, type } = params
        if (!isString(name) || !isString(dirname) || !isString(type)) {
          res.statusCode = 400
          res.end(JSON.stringify({ error: '缺少必要参数' }))
          return
        }

        const cwd = path.resolve(testFilePath, dirname)
        if (!fs.existsSync(cwd)) {
          res.statusCode = 400
          res.end(JSON.stringify({ error: '目录不存在' }))
          return
        }

        let partitionCount = 0
        const hammerParams: HammerParams = {
          name,
          dirname,
          type: type as 'object' | 'metis' | 'grid' | 'axis',
        }

        // 根据类型设置参数并确定 partition 数量
        if (type === 'object') {
          const grpFilePath = path.join(cwd, `${name}_block0.grp`)
          if (!fs.existsSync(grpFilePath)) {
            res.statusCode = 400
            res.end(
              JSON.stringify({
                error: `找不到 .grp 文件: ${grpFilePath}`,
              }),
            )
            return
          }
          partitionCount = readGrpFile(grpFilePath)
        } else if (type === 'metis') {
          const count = parseInt(params.metisCount || '0', 10)
          if (isNaN(count) || count <= 0) {
            res.statusCode = 400
            res.end(JSON.stringify({ error: 'METIS 划分数量无效' }))
            return
          }
          hammerParams.metisCount = count
          partitionCount = count
        } else if (type === 'grid') {
          const x = parseInt(params.gridX || '0', 10)
          const y = parseInt(params.gridY || '0', 10)
          const z = parseInt(params.gridZ || '0', 10)
          if (isNaN(x) || isNaN(y) || isNaN(z) || x <= 0 || y <= 0 || z <= 0) {
            res.statusCode = 400
            res.end(JSON.stringify({ error: 'grid 划分参数无效' }))
            return
          }
          hammerParams.gridX = x
          hammerParams.gridY = y
          hammerParams.gridZ = z
          partitionCount = x * y * z
        } else if (type === 'axis') {
          try {
            const axisParamsStr = params.axisParams
            if (!axisParamsStr) {
              res.statusCode = 400
              res.end(JSON.stringify({ error: 'axis 划分参数缺失' }))
              return
            }
            const axisParams = JSON.parse(decodeURIComponent(axisParamsStr))
            if (!Array.isArray(axisParams)) {
              res.statusCode = 400
              res.end(JSON.stringify({ error: 'axis 划分参数格式错误' }))
              return
            }
            hammerParams.axisParams = axisParams
            // 计算 partition 数量：每个轴划分成 count+1 份
            partitionCount = axisParams.reduce((acc, param) => {
              return acc * (param.count + 1)
            }, 1)
          } catch (error) {
            res.statusCode = 400
            res.end(JSON.stringify({ error: 'axis 划分参数解析失败' }))
            return
          }
        } else {
          res.statusCode = 400
          res.end(JSON.stringify({ error: '不支持的划分类型' }))
          return
        }

        // 执行 HAMMER 命令
        await spawnHammer(hammerParams, cwd)

        // 移动 partition 文件到子文件夹
        // 根据实际生成的文件确定 partition 数量
        const { partitionDir, actualCount, partitionGroupDir } =
          movePartitionFiles(cwd, name, partitionCount)

        res.end(
          JSON.stringify({
            success: true,
            partitionCount: actualCount, // 使用实际找到的数量
            partitionDir: path.relative(testFilePath, partitionDir),
            partitionGroupDir: path.relative(testFilePath, partitionGroupDir),
          }),
        )
      } catch (error: any) {
        res.statusCode = 400
        res.end(JSON.stringify({ error: error.message }))
      }
    } else if (url.startsWith(ReadPartitionApiUrlPrefix)) {
      // 读取 partition 文件列表
      res.setHeader('Content-Type', 'application/json')
      try {
        const params = parseQuery<{
          partitionGroupDir: string
        }>(url)

        const { partitionGroupDir } = params
        if (!isString(partitionGroupDir)) {
          res.statusCode = 400
          res.end(JSON.stringify({ error: '缺少必要参数' }))
          return
        }

        const fullPartitionGroupDir = path.resolve(testFilePath, partitionGroupDir)

        if (!fs.existsSync(fullPartitionGroupDir)) {
          res.statusCode = 400
          res.end(JSON.stringify({ error: 'partition 目录不存在' }))
          return
        }

        // 读取目录中的所有文件
        const files = fs.readdirSync(fullPartitionGroupDir)
        const fileData: Array<{ name: string; content: string }> = []

        console.log(`读取 partition 目录: ${fullPartitionGroupDir}`)
        console.log(`找到 ${files.length} 个文件/目录`)

        for (const file of files) {
          const filePath = path.join(fullPartitionGroupDir, file)
          const stats = fs.statSync(filePath)
          if (stats.isFile()) {
            const content = fs.readFileSync(filePath, 'utf-8')
            // 直接使用文件名，因为文件就在这个目录下
            fileData.push({
              name: file,
              content,
            })
            
            // ========== DEBUG: 显示文件内容信息 ==========
            const lines = content.split('\n')
            const firstFewLines = lines.slice(0, 5).join('\n')
            const fileSize = content.length
            console.log(`[DEBUG] 读取文件: ${file}`)
            console.log(`[DEBUG]   文件大小: ${fileSize} 字符`)
            console.log(`[DEBUG]   行数: ${lines.length}`)
            console.log(`[DEBUG]   前5行内容:\n${firstFewLines}`)
            // ========== END DEBUG ==========
          }
        }

        console.log(`[DEBUG] 共读取 ${fileData.length} 个文件`)
        console.log(`[DEBUG] 文件列表: ${fileData.map(f => f.name).join(', ')}`)

        res.end(JSON.stringify({ success: true, files: fileData }))
      } catch (error: any) {
        res.statusCode = 400
        res.end(JSON.stringify({ error: error.message }))
      }
    } else if (url.startsWith(ReadProjectFilesApiUrlPrefix)) {
      // 递归读取整个工程目录，用于重新加载新生成的阵列模型
      res.setHeader('Content-Type', 'application/json')
      try {
        const params = parseQuery<{ dirname: string }>(url)
        const { dirname } = params

        if (!isString(dirname)) {
          res.statusCode = 400
          res.end(JSON.stringify({ error: '缺少必要参数 dirname' }))
          return
        }

        const fullProjectDir = path.resolve(testFilePath, dirname)
        if (!fs.existsSync(fullProjectDir) || !fs.statSync(fullProjectDir).isDirectory()) {
          res.statusCode = 400
          res.end(JSON.stringify({ error: '工程目录不存在' }))
          return
        }

        const files = readDirectoryFilesRecursive(fullProjectDir, dirname)
        res.end(JSON.stringify({ success: true, files }))
      } catch (error: any) {
        res.statusCode = 400
        res.end(JSON.stringify({ error: error.message }))
      }
    } else if (url.startsWith(GetNodeBoundsApiUrlPrefix)) {
      try {
        res.setHeader('Content-Type', 'application/json')
        const params = parseQuery<{ name: string; dirname: string }>(url)
        const { name, dirname } = params

        if (!isString(name) || !isString(dirname)) {
          res.statusCode = 400
          res.end(JSON.stringify({ error: '缺少必要参数 name 或 dirname' }))
          return
        }

        const cwd = path.resolve(testFilePath, dirname)
        const nodeFilePath = path.join(cwd, `${name}_block0.node`)

        if (!fs.existsSync(nodeFilePath)) {
          res.statusCode = 400
          res.end(
            JSON.stringify({ error: `node 文件不存在: ${nodeFilePath}` }),
          )
          return
        }

        const bounds = parseNodeFileBounds(nodeFilePath)
        res.end(JSON.stringify({ success: true, bounds }))
      } catch (error: any) {
        res.statusCode = 400
        res.end(JSON.stringify({ error: error.message }))
      }
    } else if (url.startsWith(GenerateArrayApiUrlPrefix)) {
      // 生成天线阵列
      try {
        const params = parseQuery<{
          name: string
          nx: string
          ny: string
          nair: string
          precision: string
          src: string
        }>(url)

        const { name, nx, ny, nair, precision, src } = params
        const testFilePath = path.resolve(process.cwd(), '../../test')
        const srcPath = path.resolve(testFilePath, src)
        const dstRoot = testFilePath
        const parsedNx = Number.parseInt(nx, 10)
        const parsedNy = Number.parseInt(ny, 10)
        const parsedNair = Number.parseInt(nair, 10)
        const parsedPrecision = Number.parseFloat(precision)

        if (
          !isString(name) ||
          !isString(src) ||
          Number.isNaN(parsedNx) ||
          Number.isNaN(parsedNy) ||
          Number.isNaN(parsedNair) ||
          Number.isNaN(parsedPrecision)
        ) {
          res.statusCode = 400
          res.end('设计参数格式不合法')
          return
        }

        if (parsedNair !== 1 && parsedNair !== 2) {
          res.statusCode = 400
          res.end('Nair 错误')
          return
        }

        res.setHeader('Content-Type', 'text/plain')
        res.setHeader('Transfer-Encoding', 'chunked')

        const scriptPath = path.resolve(process.cwd(), 'src/array_generator.py')
        const args = [
          scriptPath,
          '--name', name,
          '--nx', String(parsedNx),
          '--ny', String(parsedNy),
          '--nair', String(parsedNair),
          '--precision', String(parsedPrecision),
          '--src', srcPath,
          '--dst_root', dstRoot
        ]

        const child = spawn('python3', args)

        child.stdout.on('data', (data) => {
          res.write(data)
        })

        child.stderr.on('data', (data) => {
          res.write(data)
        })

        child.on('close', (code) => {
          if (code === 0) {
            res.end('\nCompleted')
          } else {
            res.statusCode = 500
            res.end(`\n生成失败，退出码: ${code}`)
          }
        })

        child.on('error', (err) => {
          res.statusCode = 500
          res.end(`\n启动脚本失败: ${err.message}`)
        })

      } catch (error: any) {
        res.statusCode = 400
        res.end(error.message)
      }
    } else if (url.startsWith(ReadSparApiUrlPrefix)) {
      // 读取 .spar 文件
      try {
        res.setHeader('Content-Type', 'text/plain')
        const params = parseQuery<{ name: string; dirname: string; singleFreq?: string }>(url)
        const { name, dirname, singleFreq } = params

        if (!isString(dirname)) {
          res.statusCode = 400
          res.end('缺少必要参数 dirname')
          return
        }

        const cwd = path.resolve(testFilePath, dirname)

        if (singleFreq === '1' || singleFreq === 'true') {
          const result = readSparFromAntennaArraySingleFreq(cwd)
          if (!result.ok) {
            res.statusCode = 404
            res.end(result.error)
            return
          }
          res.end(result.content)
          return
        }

        if (!isString(name)) {
          res.statusCode = 400
          res.end('扫频模式缺少必要参数 name')
          return
        }

        const sparFilePath = path.join(cwd, `${name}_sweep.spar`)
        if (!fs.existsSync(sparFilePath)) {
          res.statusCode = 404
          res.end(`文件不存在: ${sparFilePath}`)
          return
        }
        const content = fs.readFileSync(sparFilePath, 'utf-8')
        res.end(content)
      } catch (error: any) {
        res.statusCode = 400
        res.end(error.message || '读取文件失败')
      }
    } else if (url.startsWith(N2fFrequenciesApiUrlPrefix)) {
      // 返回扫频后的频率列表（映射到 result_files/freq_i）
      res.setHeader('Content-Type', 'application/json')
      try {
        const params = parseQuery<{ name: string; dirname: string }>(url)
        const { name, dirname } = params
        if (!isString(name) || !isString(dirname)) {
          res.statusCode = 400
          res.end(JSON.stringify({ error: '缺少必要参数 name 或 dirname' }))
          return
        }
        const cwd = path.resolve(testFilePath, dirname)
        const resultFilesDir = path.join(cwd, 'result_files')
        if (!fs.existsSync(resultFilesDir)) {
          res.statusCode = 404
          res.end(JSON.stringify({ error: `目录不存在: ${resultFilesDir}` }))
          return
        }
        const entries = fs.readdirSync(resultFilesDir, { withFileTypes: true })
        const folderIndexes = entries
          .filter((entry) => entry.isDirectory())
          .map((entry) => {
            const m = entry.name.match(/^freq_(\d+)$/)
            return m ? Number(m[1]) : -1
          })
          .filter((idx) => idx > 0)
          .sort((a, b) => a - b)

        const sweepPath = path.join(cwd, `${name}_sweep.spar`)
        let sweepFrequencies: number[] = []
        if (fs.existsSync(sweepPath)) {
          sweepFrequencies = parseSweepFrequencies(fs.readFileSync(sweepPath, 'utf-8'))
        }

        const frequencies = folderIndexes.map((idx) => ({
          index: idx,
          folder: `freq_${idx}`,
          frequency: sweepFrequencies[idx - 1] ?? null,
        }))
        res.end(JSON.stringify({ success: true, frequencies }))
      } catch (error: any) {
        res.statusCode = 400
        res.end(JSON.stringify({ error: error.message || '读取 n2f 频点失败' }))
      }
    } else if (url.startsWith(RunN2fApiUrlPrefix)) {
      // 在指定频点目录执行 hdfem_ps_n2f
      res.setHeader('Content-Type', 'application/json')
      try {
        const params = parseQuery<{ name: string; dirname: string; freqIndex: string }>(url)
        const { name, dirname, freqIndex } = params
        if (!isString(name) || !isString(dirname) || !isString(freqIndex)) {
          res.statusCode = 400
          res.end(JSON.stringify({ error: '缺少必要参数 name / dirname / freqIndex' }))
          return
        }
        const indexNum = Number(freqIndex)
        if (!Number.isInteger(indexNum) || indexNum <= 0) {
          res.statusCode = 400
          res.end(JSON.stringify({ error: 'freqIndex 必须是正整数' }))
          return
        }

        const cwd = path.resolve(testFilePath, dirname)
        const resultDir = path.join(cwd, 'result_files', `freq_${indexNum}`)
        if (!fs.existsSync(resultDir)) {
          res.statusCode = 404
          res.end(JSON.stringify({ error: `频点目录不存在: ${resultDir}` }))
          return
        }

        const sweepPath = path.join(cwd, `${name}_sweep.spar`)
        if (!fs.existsSync(sweepPath)) {
          res.statusCode = 404
          res.end(JSON.stringify({ error: `扫频结果不存在: ${sweepPath}` }))
          return
        }
        const sweepFrequencies = parseSweepFrequencies(fs.readFileSync(sweepPath, 'utf-8'))
        const selectedFrequency = sweepFrequencies[indexNum - 1]
        if (selectedFrequency == null) {
          res.statusCode = 400
          res.end(JSON.stringify({ error: `freq_${indexNum} 未找到对应频率` }))
          return
        }

        const args = [
          name,
          String(selectedFrequency),
          '0',
          '0',
          '0',
          '180',
          '4',
          '0',
        ]
        const child = spawn('hdfem_ps_n2f', args, { cwd: resultDir, env: process.env })
        let stdout = ''
        let stderr = ''

        child.stdout.on('data', (chunk) => { stdout += chunk.toString() })
        child.stderr.on('data', (chunk) => { stderr += chunk.toString() })

        child.on('error', (error) => {
          res.statusCode = 500
          res.end(JSON.stringify({ error: `启动 hdfem_ps_n2f 失败: ${error.message}` }))
        })
        child.on('close', (code) => {
          const combinedOutput = `${stdout}\n${stderr}`.trim()
          const lowerOutput = combinedOutput.toLowerCase()
          const hasPowerMarkers =
            lowerOutput.includes('total power') ||
            lowerOutput.includes('average power')
          const hasRealWarningMarkers =
            lowerOutput.includes('warning') ||
            lowerOutput.includes('warn:')

          if (code !== 0 && hasPowerMarkers) {
            res.end(
              JSON.stringify({
                success: true,
                warning: hasRealWarningMarkers
                  ? `hdfem_ps_n2f 退出码 ${code}，日志中含 warning`
                  : undefined,
                frequency: selectedFrequency,
                freqIndex: indexNum,
                output: combinedOutput,
              }),
            )
            return
          }

          if (code !== 0) {
            res.statusCode = 400
            res.end(
              JSON.stringify({
                error: `hdfem_ps_n2f 退出码 ${code}`,
                output: combinedOutput,
              }),
            )
            return
          }
          res.end(
            JSON.stringify({
              success: true,
              frequency: selectedFrequency,
              freqIndex: indexNum,
              output: combinedOutput,
            }),
          )
        })
      } catch (error: any) {
        res.statusCode = 400
        res.end(JSON.stringify({ error: error.message || '执行 n2f 失败' }))
      }
    } else if (url.startsWith(ReadN2fApApiUrlPrefix)) {
      // 读取方向图计算结果 .ap 文件
      res.setHeader('Content-Type', 'text/plain; charset=utf-8')
      try {
        const params = parseQuery<{ name: string; dirname: string; freqIndex: string }>(url)
        const { name, dirname, freqIndex } = params

        if (!isString(name) || !isString(dirname) || !isString(freqIndex)) {
          res.statusCode = 400
          res.end(JSON.stringify({ error: '缺少必要参数 name / dirname / freqIndex' }))
          return
        }

        const indexNum = Number(freqIndex)
        if (!Number.isInteger(indexNum) || indexNum <= 0) {
          res.statusCode = 400
          res.end(JSON.stringify({ error: 'freqIndex 必须是正整数' }))
          return
        }

        const cwd = path.resolve(testFilePath, dirname)
        const resultDir = path.join(cwd, 'result_files', `freq_${indexNum}`)
        if (!fs.existsSync(resultDir)) {
          res.statusCode = 404
          res.end(JSON.stringify({ error: `频点目录不存在: ${resultDir}` }))
          return
        }

        const expectedApPath = path.join(resultDir, `${name}.ap`)
        let apPath = expectedApPath
        if (!fs.existsSync(apPath)) {
          // 兜底：找任意 .ap 文件（有的项目可能用固定文件名）
          const apCandidates = fs
            .readdirSync(resultDir)
            .filter((f) => f.toLowerCase().endsWith('.ap'))
          if (apCandidates.length === 0) {
            res.statusCode = 404
            res.end(JSON.stringify({ error: `未找到 .ap 文件: ${resultDir}` }))
            return
          }
          apPath = path.join(resultDir, apCandidates[0])
        }

        const content = fs.readFileSync(apPath, 'utf-8')
        res.end(content)
      } catch (error: any) {
        res.statusCode = 400
        res.end(JSON.stringify({ error: error.message || '读取 n2f .ap 失败' }))
      }
    } else if (url.startsWith(SldMeshViewApiUrlPrefix)) {
      // 调用 view_sld_mesh_v4.py
      try {
        res.setHeader('Content-Type', 'application/json; charset=utf-8')
        const params = parseQuery<{ dirname: string; name?: string; inputFile?: string; domain?: string }>(url)
        const { dirname, name, inputFile, domain } = params

        if (!isString(dirname)) {
          res.statusCode = 400
          res.end('缺少必要参数 dirname')
          return
        }

        const cwd = path.resolve(testFilePath, dirname)
        if (!fs.existsSync(cwd)) {
          res.statusCode = 404
          res.end('目录不存在: ' + dirname)
          return
        }

        // 脚本用法: python view_sld_mesh_v4.py {project_name|grp|array-root} --out-dir out_dir [--domain xxx.domain]
        // 你的标准仿真：test/{name}/Block0..BlockN + {name}.domain => 优先走 array-root
        const hasBlockDirs = fs.readdirSync(cwd, { withFileTypes: true })
          .some((d) => d.isDirectory() && d.name.toUpperCase().startsWith('BLOCK'))

        let target: string
        if (hasBlockDirs) {
          target = cwd // array-root 模式：target 直接传根目录
        } else if (isString(inputFile) && inputFile.trim()) {
          const raw = inputFile.trim()
          if (raw.endsWith('.grp')) {
            target = path.join(cwd, raw)
            if (!fs.existsSync(target)) {
              res.statusCode = 404
              res.end(JSON.stringify({ error: '文件不存在: ' + raw }))
              return
            }
          } else {
            target = raw
          }
        } else if (isString(name) && name.trim()) {
          target = name.trim()
        } else {
          res.statusCode = 400
          res.end(JSON.stringify({ error: '请提供 name（项目名）或 inputFile（如 xxx_block0.grp）' }))
          return
        }

        const scriptPath =
          process.env.SLD_MESH_VIEW_SCRIPT ||
          [
            // 典型：从 server/ 启动（pnpm -F server dev），cwd=.../web_change3/server
            path.resolve(process.cwd(), 'src/view_sld_mesh_v4.py'),
            // 从仓库根启动时的兜底
            path.resolve(process.cwd(), 'server/src/view_sld_mesh_v4.py'),
            path.resolve(process.cwd(), '../server/src/view_sld_mesh_v4.py'),
          ].find((p) => fs.existsSync(p))

        if (!scriptPath || !fs.existsSync(scriptPath)) {
          res.statusCode = 503
          res.end(
            'SLD Mesh 视图脚本未找到。请设置环境变量 SLD_MESH_VIEW_SCRIPT 或确保 server/src/view_sld_mesh_v4.py 存在',
          )
          return
        }

        cleanupOldBundles()
        const token = `${Date.now()}_${Math.random().toString(36).slice(2)}`
        const outDir = path.join(os.tmpdir(), `sld_bundle_${token}`)

        const args: string[] = [scriptPath, target, '--out-dir', outDir, '--force']
        // domain：array-root 时，默认用 {name}.domain（如 patch.domain）
        const domainCandidates: string[] = []
        if (isString(domain) && domain.trim()) {
          domainCandidates.push(domain.trim())
        }
        if (isString(name) && name.trim()) {
          const n = name.trim()
          domainCandidates.push(`${n}.domain`)
          domainCandidates.push(`${n.replace(/_\\d+x\\d+$/, '')}.domain`)
        }
        // 某些目录（如 patch_3x3）domain 文件名不带 _3x3：再尝试取 dirname 的前缀
        if (dirname.includes('_')) {
          domainCandidates.push(`${dirname.split('_')[0]}.domain`)
        }
        domainCandidates.push(`${dirname.replace(/_\\d+x\\d+$/, '')}.domain`)
        const domRel = domainCandidates.find((d) => fs.existsSync(path.isAbsolute(d) ? d : path.join(cwd, d)))
        if (domRel) {
          const domPath = path.isAbsolute(domRel) ? domRel : path.join(cwd, domRel)
          args.push('--domain', domPath)
        }

        const child = spawn('python3', args, {
          cwd,
          env: process.env,
        })

        let stderr = ''
        child.stderr.setEncoding('utf-8')
        child.stderr.on('data', (chunk) => { stderr += chunk })

        child.on('error', (err) => {
          res.statusCode = 500
          res.end('启动脚本失败: ' + (err.message || String(err)))
        })
        child.on('close', (code) => {
          if (code === 0) {
            try {
              const indexPath = path.join(outDir, 'index.html')
              if (!fs.existsSync(indexPath)) {
                res.statusCode = 500
                res.end(JSON.stringify({ error: 'bundle 生成成功但缺少 index.html' }))
                return
              }
              sldMeshBundles.set(token, { dir: outDir, createdAt: Date.now() })
              res.end(
                JSON.stringify({
                  success: true,
                  url: `${SldMeshBundleApiUrlPrefix}/${token}/index.html`,
                }),
              )
            } catch (e: any) {
              res.statusCode = 500
              res.end(JSON.stringify({ error: e?.message || String(e) }))
            }
          } else {
            res.statusCode = 500
            res.end(JSON.stringify({ error: stderr || `脚本退出码: ${code}` }))
          }
        })
      } catch (error: any) {
        res.statusCode = 400
        res.end(JSON.stringify({ error: error.message || 'sld-mesh-view 请求失败' }))
      }
    }
  } catch (error) {
    res.statusCode = 400
    res.end(error instanceof Error ? error.message : String(error))
  }
})

app.listen(3000, '0.0.0.0', () => {
  console.log('Server is running on http://localhost:3000')
})
