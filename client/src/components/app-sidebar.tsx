import {
  Sidebar,
  SidebarContent,
  SidebarGroup,
  SidebarGroupContent,
  SidebarGroupLabel,
  SidebarMenu,
  SidebarMenuButton,
  SidebarMenuItem,
} from '@/components/ui/sidebar'
import DirectoryPicker from './DirectoryPicker'
import { useContext, useEffect, useMemo, useState } from 'react'
import { ModelContext } from '@/context/model'
import { Label } from './ui/label'
import { Checkbox } from './ui/checkbox'
import { allCommonColors } from '@/lib/colors'
import { Mesh } from 'three'
import Params from './Params'
import Hammer from './Hammer'
import ArrayDesign from './ArrayDesign'
import useFileStore from '@/store/file'
import { AntennaArrayN2f } from './AntennaArrayN2f'

export function AppSidebar() {
  const { instance, sceneRef, renderRef } = useContext(ModelContext)
  const scene = sceneRef!.current!
  const render = renderRef!.current!
  const antennaArray = useFileStore('antennaArray')
  const markNodeKeys = useMemo(
    () => instance?.markNodeMapKeys || [],
    [instance],
  )

  const faceMap: Record<string, Mesh> = {}
  
  // 天线阵列模式下的面数据
  const [antennaArrayFaceData, setAntennaArrayFaceData] = useState<any>((window as any).antennaArrayFaceData)
  // 用于强制更新checkbox状态
  const [faceVisibilityState, setFaceVisibilityState] = useState<Record<string, boolean>>({})
  
  // 监听天线阵列边界数据更新事件
  useEffect(() => {
    const handleDataUpdate = () => {
      setAntennaArrayFaceData((window as any).antennaArrayFaceData)
    }
    
    window.addEventListener('antennaArrayFaceDataUpdated', handleDataUpdate)
    return () => {
      window.removeEventListener('antennaArrayFaceDataUpdated', handleDataUpdate)
    }
  }, [])
  
  // 当antennaArray变化时，同步更新antennaArrayFaceData状态
  useEffect(() => {
    setAntennaArrayFaceData((window as any).antennaArrayFaceData)
  }, [antennaArray])

  useEffect(() => {
    if (!markNodeKeys || markNodeKeys.length === 0) {
      return
    }
    markNodeKeys.forEach((key, i) => {
      const mesh = instance!.getFaceMesh(key, allCommonColors[i])
      faceMap[key] = mesh
      scene.add(mesh)
    })
    render()
  }, [markNodeKeys])
  
  // 天线阵列模式下的面显示控制
  useEffect(() => {
    if (!antennaArray) {
      // 如果不是天线阵列模式，清理状态
      setFaceVisibilityState({})
      return
    }
    
    if (!antennaArrayFaceData) {
      // 如果数据还没准备好，清理状态并等待
      setFaceVisibilityState({})
      return
    }
    
    // 同步faceVisibility状态
    if (antennaArrayFaceData.faceVisibility) {
      setFaceVisibilityState({ ...antennaArrayFaceData.faceVisibility })
    }
    
    // 创建一个包装函数来更新可见性并触发React重新渲染
    const originalUpdate = antennaArrayFaceData.updateFaceVisibility
    if (originalUpdate) {
      antennaArrayFaceData.updateFaceVisibility = (boundaryName: string, visible: boolean) => {
        originalUpdate(boundaryName, visible)
        // 更新React状态以触发重新渲染
        setFaceVisibilityState(prev => ({
          ...prev,
          [boundaryName]: visible
        }))
      }
    }
  }, [antennaArray, antennaArrayFaceData])

  return (
    <Sidebar>
      <SidebarContent>
        <SidebarGroup>
          <SidebarGroupLabel>导入工程</SidebarGroupLabel>
          <SidebarGroupContent className="w-auto">
            <DirectoryPicker />
          </SidebarGroupContent>
        </SidebarGroup>
        {!antennaArray && !!markNodeKeys.length && (
          <SidebarGroup>
            <SidebarGroupLabel>模型</SidebarGroupLabel>
            <SidebarGroupContent>
              <SidebarMenu>
                {markNodeKeys.map((key) => (
                  <SidebarMenuItem key={key}>
                    <SidebarMenuButton size="sm" asChild>
                      <Label
                        htmlFor={key}
                        className="flex items-center space-x-0"
                      >
                        <Checkbox
                          defaultChecked={true}
                          onCheckedChange={(checked) => {
                            if (checked) {
                              scene.add(faceMap[key])
                            } else {
                              scene.remove(faceMap[key])
                            }
                            render()
                          }}
                          id={key}
                        />
                        <div>
                          {instance?.bc[key] === 'abc'
                            ? '吸收边界'
                            : instance?.bc[key]}
                        </div>
                      </Label>
                    </SidebarMenuButton>
                  </SidebarMenuItem>
                ))}
              </SidebarMenu>
            </SidebarGroupContent>
          </SidebarGroup>
        )}
        {antennaArray && antennaArrayFaceData && antennaArrayFaceData.faceNames && antennaArrayFaceData.faceNames.length > 0 && (
          <SidebarGroup>
            <SidebarGroupLabel>模型</SidebarGroupLabel>
            <SidebarGroupContent>
              <SidebarMenu>
                {antennaArrayFaceData.faceNames.map((faceName: string) => (
                  <SidebarMenuItem key={faceName}>
                    <SidebarMenuButton size="sm" asChild>
                      <Label
                        htmlFor={`antenna_face_${faceName}`}
                        className="flex items-center space-x-0"
                      >
                        <Checkbox
                          checked={faceVisibilityState[faceName] !== false}
                          onCheckedChange={(checked) => {
                            if (antennaArrayFaceData?.updateFaceVisibility) {
                              antennaArrayFaceData.updateFaceVisibility(faceName, checked as boolean)
                              // 立即更新本地状态
                              setFaceVisibilityState(prev => ({
                                ...prev,
                                [faceName]: checked as boolean
                              }))
                            }
                          }}
                          id={`antenna_face_${faceName}`}
                        />
                        <div>
                          {antennaArrayFaceData.faceDisplayNames[faceName] || faceName}
                        </div>
                      </Label>
                    </SidebarMenuButton>
                  </SidebarMenuItem>
                ))}
              </SidebarMenu>
            </SidebarGroupContent>
          </SidebarGroup>
        )}
        {!antennaArray && (
          <SidebarGroup>
            <SidebarGroupLabel>网格划分</SidebarGroupLabel>
            <SidebarGroupContent>
              <Hammer />
            </SidebarGroupContent>
          </SidebarGroup>
        )}
        <SidebarGroup>
          <SidebarGroupLabel>仿真</SidebarGroupLabel>
          <SidebarGroupContent>
            <Params isAntennaArray={!!antennaArray} />
            {antennaArray && <AntennaArrayN2f />}
          </SidebarGroupContent>
        </SidebarGroup>
        {!antennaArray && (
          <SidebarGroup>
            <SidebarGroupLabel>设计</SidebarGroupLabel>
            <SidebarGroupContent>
              <ArrayDesign />
            </SidebarGroupContent>
          </SidebarGroup>
        )}
      </SidebarContent>
    </Sidebar>
  )
}
