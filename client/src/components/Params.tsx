import { memo, useEffect } from 'react'
import { Input } from './ui/input'
import { Label } from './ui/label'
import useSimulationStore, {
  FrequencyEnum,
  MethodEnum,
  useSimulationParamsStore,
} from '@/store/simulation'
import {
  Select,
  SelectContent,
  SelectGroup,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from './ui/select'

interface ParamsProps {
  isAntennaArray?: boolean
}

const Params = memo(({ isAntennaArray = false }: ParamsProps) => {
  const params = useSimulationParamsStore()
  const setMethod = useSimulationParamsStore('setMethod')
  const method = useSimulationParamsStore('method')
  const isDesigning = useSimulationStore('isDesigning')
  const isMulti = params.resolveType === FrequencyEnum.multi

  // 如果是天线阵列模式，默认设置为迭代法
  useEffect(() => {
    if (isAntennaArray && method !== MethodEnum.iterate) {
      setMethod(MethodEnum.iterate)
    }
  }, [isAntennaArray, method, setMethod])

  return (
    <div className="mt-2">
      <div className="grid w-full max-w-sm items-center gap-1.5">
        <Label htmlFor="exec-solve">求解类型</Label>
        <Select
          defaultValue={FrequencyEnum.single}
          onValueChange={(value) => params.setResolveType(value)}
          disabled={isDesigning}
        >
          <SelectTrigger id="exec-solve" className="w-[180px]">
            <SelectValue placeholder="选择求解器类型" />
          </SelectTrigger>
          <SelectContent>
            <SelectGroup>
              <SelectItem value={FrequencyEnum.single}>单频率点求解</SelectItem>
              <SelectItem value={FrequencyEnum.multi}>离散频率扫描</SelectItem>
            </SelectGroup>
          </SelectContent>
        </Select>
      </div>
      <div className="grid w-full mt-2 max-w-sm items-center gap-1.5">
        <Label htmlFor="exec-solve">求解器方法</Label>
        <Select
          defaultValue={isAntennaArray ? MethodEnum.iterate : MethodEnum.direct}
          value={method || (isAntennaArray ? MethodEnum.iterate : MethodEnum.direct)}
          onValueChange={(value) => setMethod(value)}
          disabled={isAntennaArray || isDesigning}
        >
          <SelectTrigger id="exec-solve" className="w-[180px]">
            <SelectValue placeholder="选择求解器方法" />
          </SelectTrigger>
          <SelectContent>
            <SelectGroup>
              {!isAntennaArray && (
                <SelectItem value={MethodEnum.direct}>直接法</SelectItem>
              )}
              <SelectItem value={MethodEnum.iterate}>迭代法</SelectItem>
            </SelectGroup>
          </SelectContent>
        </Select>
      </div>
      <div className="grid w-full mt-2 max-w-sm items-center gap-1.5">
        <Label>频率 [MHz]</Label>
        <Input
          type="number"
          value={params.frequencyStart}
          onChange={(e) => params.setFrequencyStart(e.target.value)}
          placeholder={`仿真频率${isMulti ? '(起点)' : ''}`}
          disabled={isDesigning}
        />
        {isMulti && (
          <>
            <Input
              type="number"
              value={params.frequencyEnd}
              onChange={(e) => params.setFrequencyEnd(e.target.value)}
              placeholder="仿真频率终点"
              disabled={isDesigning}
            />
            <Input
              type="number"
              value={params.count}
              onChange={(e) => params.setCount(+e.target.value)}
              placeholder="离散频率扫描个数"
              disabled={isDesigning}
            />
          </>
        )}
      </div>
      <div className="grid w-full mt-2 max-w-sm items-center gap-1.5">
        <Label htmlFor="exec-div">迭代法收敛误差</Label>
        <Input
          type="number"
          id="exec-div"
          value={params.deviation}
          onChange={(e) => params.setDeviation(e.target.value)}
          placeholder="迭代法收敛误差"
          disabled={isDesigning}
        />
      </div>
    </div>
  )
})

export default Params
