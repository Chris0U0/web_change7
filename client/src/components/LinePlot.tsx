import Draggable from 'react-draggable'
import useSimulationStore from '@/store/simulation'
import { useEffect, useMemo, useRef } from 'react'
import Chart from '@/lib/chart'
import { CloseIcon } from './icons'

const DataPrefix = 'Frequency sweep completed.'

interface LinePlotProps {
  hidden: () => void
}

function LinePlot({ hidden }: LinePlotProps) {
  const simulationData = useSimulationStore('data')
  const domRef = useRef<HTMLCanvasElement>(null)
  const chartRef = useRef<InstanceType<typeof Chart>>()

  const data = useMemo(() => {
    const sweepDataIndex = simulationData.lastIndexOf(DataPrefix)
    const sweepData = simulationData
      .slice(sweepDataIndex + DataPrefix.length + 1)
      .trim()
    const lines = sweepData.split('\n')
    const labels: number[] = []
    const datasets: number[] = []
    for (const line of lines) {
      const [frequency, value] = line.split(' ')
      labels.push(Number(frequency))
      datasets.push(20 * Math.log10(Number(value)))
    }
    return {
      x: labels,
      y: datasets,
    }
  }, [simulationData])

  useEffect(() => {
    if (chartRef.current) {
      chartRef.current.destroy()
    }
    const chartDom = domRef.current!
    chartRef.current = new Chart(chartDom, {
      type: 'line',
      data: {
        labels: data.x,
        datasets: [
          {
            label: 'Reference',
            data: data.y,
            borderWidth: 1,
          },
        ],
      },
      options: {
        plugins: {
          title: {
            display: true,
            text: 's parameter sweep results',
          },
        },
        scales: {
          x: {
            display: true,
            title: {
              display: true,
              text: 'Frequency [GHz]',
            },
          },
          y: {
            display: true,
            title: {
              display: true,
              text: '$|s_{11}|$ [dB]',
            },
          },
        },
      },
    })
  }, [data])

  return (
    <Draggable>
      <div
        style={{
          zIndex: 99999,
        }}
        className="fixed top-1/2 left-1/2 transform -translate-x-1/2 -translate-y-1/2 bg-sidebar p-4 rounded-md shadow-sm"
      >
        <div className="absolute top-2 right-2 inline-block" onClick={hidden}>
          <CloseIcon />
        </div>
        <canvas width={460} height={340} ref={domRef}></canvas>
      </div>
    </Draggable>
  )
}

export default LinePlot
