// Based on ./hdfem_frequncy_sweep.py
import fs from 'node:fs'
import { SimulationParams } from './types'
import path from 'node:path'
import { spawnHduFem } from './utils'
import { RequestListener } from 'node:http'

export function frequencySweep({
  name, //项目名称
  cwd,  //工作目录
  frequencyStart,  //起始频率
  frequencyEnd,   //结束频率
  step, //频率步长
  res,  //HTTP 响应对象
}: SimulationParams & {
  cwd: string
  step: number
  res: Parameters<RequestListener>[1]
}) {
  // 输出文件
  const outputFile = path.join(cwd, `${name}_sweep.spar`)
  // 确保输出文件是空的
  if (fs.existsSync(outputFile)) {
    fs.rmSync(outputFile)
  }
  const processData: string[] = [] // 初始化字符串
  let index = 0
  let freq = frequencyStart
  const errorHandler = (data: Error) => {
    res.statusCode = 400
    res.end(data)
  }
  // 例如频率范围是 1000-2000，步长是 100
  // 由于传输编码方式是 chunked，因此需要先显示 1000 的打印数据，然后再显示 1100 的打印数据....
  // 如果不是递归调用，使用 for 循环会导致频率之间的打印信息错位（异步 spawn）
  function doSpawn() {
    if (freq > frequencyEnd) {
      res.write(`Frequency sweep completed.\n${processData.join('')}`)
      res.end()
    } else {
      const process = spawnHduFem({ name, frequency: String(freq), cwd })
      process.stdout.on('data', (data) => {
        res.write(data)
      })
      process.stderr.on('data', errorHandler)
      process.stdout.on('error', errorHandler)
      process.stdout.on('end', () => {
        processData[index] = ''
        // 合并结果
        const sparFile = path.join(cwd, `${name}_block0.spar`)
        if (fs.existsSync(sparFile)) {
          const lines = fs.readFileSync(sparFile, 'utf-8').split(/\r?\n/g) // 读取所有行
          // 处理每一行，提取所需的数据
          for (let i = 0; i < lines.length; i++) {
            const values = lines[i].trim().split(/\s+/) // 去掉行末的换行符，并按空格分割
            if (i === 0) {
              processData[index] += values[0]
            } else if (values.length >= 4) {
              const otherValues = values.slice(2).join(' ') // 取出第二个值后的所有值
              processData[index] += ` ${otherValues}` // 添加到字符串中，前面加一个空格
            }
          }
          processData[index] += '\n'
          // 前端只需要数据，不需要写文件
          // 将处理后的数据写入输出文件
          // fs.writeFileSync(outputFile, processData + '\n', { flag: 'a' }) // 写入文件
          res.write(`Processed data written to ${outputFile}`)
        } else {
          res.write(`Warning: ${sparFile} not found for frequency ${freq} MHz`)
        }
        index++
        freq += step
        doSpawn()
      })
    }
  }
  doSpawn()
}
