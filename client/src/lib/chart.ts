import {
  Chart,
  Colors,
  CategoryScale,
  LinearScale,
  Legend,
  LineElement,
  LineController,
  PointElement,
  BarElement,
  BarController,
  ScatterController,
} from 'chart.js'

Chart.register(
  Colors,
  CategoryScale,
  LinearScale,
  Legend,
  LineElement,
  LineController,
  PointElement,
  BarController,
  BarElement,
  ScatterController,
)

export default Chart
