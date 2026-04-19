import Chart from './chart'
import chartDataLabelsPlugin from 'chartjs-plugin-datalabels'

export interface PerformanceInfo {
  render: number
  data: number
}

export function drawPerformance(info: PerformanceInfo[]) {
  const x = info.map((_, i) => `网格文件${i + 1}`)
  const y1 = info.map(({ render }) => render)
  const y2 = info.map(({ data }) => data)
  const link = document.createElement('a')
  const canvas1 = document.createElement('canvas')
  const canvas2 = document.createElement('canvas')

  canvas1.className = 'fixed inset-0'
  canvas2.className = 'fixed inset-0'
  canvas1.style.zIndex = '-1'
  canvas2.style.zIndex = '-1'
  document.body.appendChild(canvas1)
  document.body.appendChild(canvas2)
  const saveImg = (base64: string) => {
    link.href = base64
    link.download = 'chart.png'
    link.click()
  }
  new Chart(canvas1, {
    type: 'bar',
    data: {
      labels: x,
      datasets: [
        {
          label: '渲染时间',
          data: y1,
          borderWidth: 1,
        },
      ],
    },
    options: {
      plugins: {
        title: {
          display: true,
          text: '性能测试结果',
        },
      },
      scales: {
        y: {
          display: true,
          title: {
            display: true,
            text: '消耗时间(ms)',
          },
        },
      },
      animation: {
        onComplete() {
          const base64 = canvas1.toDataURL('image/png')
          saveImg(base64)
        },
      },
    },
    plugins: [chartDataLabelsPlugin],
  })
  new Chart(canvas2, {
    type: 'bar',
    data: {
      labels: x,
      datasets: [
        {
          label: '数据处理时间',
          data: y2,
          borderWidth: 1,
        },
      ],
    },
    options: {
      plugins: {
        title: {
          display: true,
          text: '性能测试结果',
        },
      },
      scales: {
        y: {
          display: true,
          title: {
            display: true,
            text: '消耗时间(ms)',
          },
        },
      },
      animation: {
        onComplete() {
          const base64 = canvas2.toDataURL('image/png')
          saveImg(base64)
        },
      },
    },
    plugins: [chartDataLabelsPlugin],
  })
}
