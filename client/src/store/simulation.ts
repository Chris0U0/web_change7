import { createStore } from '@plumbiu/react-store'

const useSimulationStore = createStore({
  data: '',
  simulationCompleted: false,
  isDesigning: false, 
  setSimulationData(data: string) {
    this.$set({ data })
  },
  appendSimulationData(chunk: string) {
    this.$set({ data: `${this.data}${chunk}` })
  },
  setSimulationCompleted(simulationCompleted: boolean) {
    this.$set({ simulationCompleted })
  },
  setIsDesigning(isDesigning: boolean) {
    this.$set({ isDesigning })
  },
})

export default useSimulationStore

type Params = string | undefined

export const FrequencyEnum = {
  single: '0',
  multi: '1',
}

export const MethodEnum = {
  direct: '0',
  iterate: '1',
}

export const useSimulationParamsStore = createStore({
  resolveType: FrequencyEnum.single,
  name: undefined as Params,
  frequencyStart: undefined as Params,
  frequencyEnd: undefined as Params,
  deviation: undefined as Params,
  dirname: undefined as Params,
  method: undefined as Params,
  count: undefined as number | undefined,
  setName(name: string) {
    this.$set({ name })
  },
  setFrequencyStart(frequencyStart: Params) {
    this.$set({ frequencyStart })
  },
  setFrequencyEnd(frequencyEnd: Params) {
    this.$set({ frequencyEnd })
  },
  setDeviation(deviation: string) {
    this.$set({ deviation })
  },
  setDirname(dirname: string) {
    this.$set({ dirname })
  },
  setMethod(method: string) {
    this.$set({ method })
  },
  setResolveType(resolveType: string) {
    this.$set({ resolveType })
  },
  setCount(count: number) {
    this.$set({ count })
  },

})
