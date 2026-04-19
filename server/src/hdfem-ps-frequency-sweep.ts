// hdfem_ps 扫频功能实现
// 调用 Python 脚本 hdfem_ps_frequency_sweep_driver_multithread.py
import { spawn } from 'node:child_process'
import path from 'node:path'
import fs from 'node:fs'
import { RequestListener } from 'node:http'
import { HdfemPsParams } from './types'

declare const __dirname: string

function getScriptPath(): string {
  try {
    if (typeof __dirname !== 'undefined') {
      const distPath = path.resolve(__dirname, 'hdfem_ps_frequency_sweep_driver_multithread.py')
      if (fs.existsSync(distPath)) {
        return distPath
      }
    }
  } catch {
  }

  const possiblePaths = [
    path.resolve(process.cwd(), 'server/src/hdfem_ps_frequency_sweep_driver_multithread.py'),
    path.resolve(process.cwd(), 'src/hdfem_ps_frequency_sweep_driver_multithread.py'),
    path.resolve(process.cwd(), 'server/dist/hdfem_ps_frequency_sweep_driver_multithread.py'),
    path.resolve(process.cwd(), 'dist/hdfem_ps_frequency_sweep_driver_multithread.py'),
  ]
  
  for (const scriptPath of possiblePaths) {
    if (fs.existsSync(scriptPath)) {
      return scriptPath
    }
  }
  
  return possiblePaths[0]
}

export function hdfemPsFrequencySweep({
  name,
  cwd,
  frequencyStart,
  frequencyEnd,
  step,
  tolerance,
  numThreads,
  res,
}: Omit<HdfemPsParams, 'storeResults'> & {
  cwd: string
  res: Parameters<RequestListener>[1]
}) {
  // Python 脚本路径
  const scriptPath = getScriptPath()
  
  // 验证脚本文件是否存在
  if (!fs.existsSync(scriptPath)) {
    res.statusCode = 400
    res.end(`Python script not found: ${scriptPath}`)
    return
  }
  
  // 验证工作目录是否存在
  if (!fs.existsSync(cwd)) {
    res.statusCode = 400
    res.end(`Working directory not found: ${cwd}`)
    return
  }
  
  // hdfem_ps 可执行文件路径（默认在 /usr/local/bin/hdfem_ps）
  const exePath = '/usr/local/bin/hdfem_ps'
  
  // 构建 Python 命令参数
  const args = [
    scriptPath,
    '-e', exePath,
    '--start-freq', String(frequencyStart),
    '--end-freq', String(frequencyEnd),
    '-p', name,
    '-w', './',
    '-s', String(step),
    '-t', String(tolerance),
    '--num-threads', String(numThreads || 1),
    '--store-results',
  ]
  
  // 调试日志
  console.log('[hdfemPsFrequencySweep] 参数:')
  console.log('  name:', name)
  console.log('  cwd:', cwd)
  console.log('  frequencyStart:', frequencyStart)
  console.log('  frequencyEnd:', frequencyEnd)
  console.log('  step:', step)
  console.log('  tolerance:', tolerance)
  console.log('  scriptPath:', scriptPath)
  console.log('  完整命令: cd', cwd, '&& python3', args.join(' '))
  
  const errorHandler = (data: Error | Buffer) => {
    res.statusCode = 400
    res.end(data.toString())
  }
  
  // 执行 Python 脚本
  const pythonProcess = spawn('python3', args, {
    cwd,
    env: {
      ...process.env,
      PYTHONUNBUFFERED: '1',
    },
  })
  
  // 实时输出到前端
  pythonProcess.stdout.on('data', (data) => {
    res.write(data)
  })
  
  // 收集 stderr 输出用于错误诊断
  let stderrOutput = ''
  pythonProcess.stderr.on('data', (data) => {
    const errorText = data.toString()
    stderrOutput += errorText
    // Python 脚本的错误输出也发送给前端
    res.write(Buffer.from(`[ERROR] `))
    res.write(data)
  })
  
  pythonProcess.on('close', (code) => {
    if (code !== 0) {
      console.error(`[hdfemPsFrequencySweep] Python script exited with code ${code}`)
      console.error(`[hdfemPsFrequencySweep] STDERR output:`, stderrOutput)
      res.statusCode = 400
      res.end(`Python script exited with code ${code}\n${stderrOutput}`)
      return
    }
    res.end()
  })
  
  pythonProcess.on('error', (error) => {
    console.error(`[hdfemPsFrequencySweep] Failed to start Python script:`, error)
    console.error(`[hdfemPsFrequencySweep] Script path: ${scriptPath}`)
    console.error(`[hdfemPsFrequencySweep] Working directory: ${cwd}`)
    errorHandler(new Error(`Failed to start Python script: ${error.message}`))
  })
}

