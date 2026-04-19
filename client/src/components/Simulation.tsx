import useSimulationStore from '@/store/simulation'
import { useEffect, useRef } from 'react'

function Simulation() {
  const data = useSimulationStore('data')
  const preRef = useRef<HTMLPreElement>(null)
  useEffect(() => {
    const dom = preRef.current!
    dom.scrollTo({ top: dom.scrollHeight, behavior: 'smooth' })
  }, [data])
  return (
    <pre
      ref={preRef}
      className="whitespace-pre-line bg-sidebar fixed bottom-0 left-[--sidebar-width] right-0 h-36 overflow-auto border-t"
    >
      {data}
    </pre>
  )
}

export default Simulation
