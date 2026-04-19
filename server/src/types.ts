export interface SimulationParams {
  name: string
  frequencyStart: number
  frequencyEnd: number
  deviation: number
  dirname: string
  method: string
  resolveType: string
  step: number
}

export interface HdfemPsParams {
  name: string
  frequencyStart: number
  frequencyEnd?: number
  tolerance: number
  dirname: string
  step?: number
  numThreads?: number
  storeResults?: boolean
}

export interface PlotParams {
  name: string
}

export interface HammerParams {
  name: string
  dirname: string
  type: 'object' | 'metis' | 'grid' | 'axis'
  metisCount?: number
  gridX?: number
  gridY?: number
  gridZ?: number
  axisParams?: Array<{
    axis: 'x' | 'y' | 'z'
    count: number
    positions: number[]
  }>
}

