import { memo, useContext, useEffect, useMemo, useRef } from 'react'
import * as THREE from 'three'
import { OrbitControls } from 'three/examples/jsm/Addons.js'
import { GUI } from 'lil-gui'
import { NodeMesh } from '../lib/three'
import { getCamera, getRenderer } from '../lib/three'
import useFileStore from '@/store/file'
import { ModelContext } from '@/context/model'
import { allCommonColors } from '@/lib/colors'
import { createPartitionsGUI, createAntennaArrayGUI, createBasicMeshGUI } from './ThreeModelGUI'

const ThreeModel = memo(() => {
  const { rendererRef, cameraRef, sceneRef, renderRef, setInstance } =
    useContext(ModelContext)
  const domRef = useRef<HTMLDivElement>(null)
  const nodeStr = useFileStore('node')
  const tetraStr = useFileStore('tetra')
  const bcStr = useFileStore('bc')
  const bcmapStr = useFileStore('bcmap')
  const partitions = useFileStore('partitions')
  const antennaArray = useFileStore('antennaArray')
  const setRenderCompleted = useFileStore('setRenderCompleted')
  const setRenderDuration = useFileStore('setRenderDuration')
  const setDataHandleDuration = useFileStore('setDataHandleDuration')
  const analysisDuration = useFileStore('analysisDuration')
  const dataHandleDuration = useRef(0)

  // 处理单个网格或分区网格
  const instance = useMemo(() => {
    let start = Date.now()

    // 如果有 partitions，创建一个虚拟实例用于兼容性
    // 实际渲染会在 useEffect 中处理所有 partitions
    if (partitions && partitions.partitions.length > 0) {
      const firstPartition = partitions.partitions[0]
      
      // 创建一个标记实例，$invalid 设为 true 以触发渲染
      // partition 文件没有 bc 文件，但我们传入一个占位符以确保实例有效
      const instance = new NodeMesh(
        firstPartition.node,
        firstPartition.tetra,
        '0', // 传入一个非空字符串作为占位符
        firstPartition.bcmap,
      )
      dataHandleDuration.current = Date.now() - start
      // 强制设置为 invalid 以触发渲染逻辑
      if (!instance.$invalid) {
        instance.$invalid = true
      }
      return instance
    }

    // 否则使用原始网格
    const instance = new NodeMesh(nodeStr, tetraStr, bcStr, bcmapStr)
    dataHandleDuration.current = Date.now() - start
    return instance
  }, [nodeStr, tetraStr, bcStr, bcmapStr, partitions])

  // 在 useEffect 中更新 instance 到 context，避免在渲染期间更新状态
  useEffect(() => {
    setInstance(instance)
  }, [instance, setInstance])

  useEffect(() => {
    // 如果有天线阵列，不需要 instance
    if (antennaArray) {
      // 继续执行渲染逻辑
    } else if (!instance || (!instance.$invalid && !partitions)) {
      return
    }
    
    // 清理旧资源
    // 先清理旧的 GUI 实例（在移除DOM之前）
    const oldGuiElements = document.querySelectorAll('.lil-gui')
    oldGuiElements.forEach(guiEl => {
      // 尝试找到对应的GUI实例并销毁
      try {
        // 如果GUI实例还在，先销毁它
        if (guiEl.parentNode) {
          guiEl.remove()
        }
      } catch (e) {
        // 如果移除失败，忽略错误
      }
    })
    
    // 清理旧的天线阵列边界数据
    if ((window as any).antennaArrayFaceData) {
      delete (window as any).antennaArrayFaceData
      window.dispatchEvent(new CustomEvent('antennaArrayFaceDataUpdated'))
    }
    
    // 清理旧的 renderer DOM 元素和 renderer 实例
    if (rendererRef?.current) {
      const oldRenderer = rendererRef.current
      const oldCanvas = oldRenderer.domElement
      if (oldCanvas && oldCanvas.parentNode) {
        oldCanvas.parentNode.removeChild(oldCanvas)
      }
      oldRenderer.dispose()
      rendererRef.current = null as any
    }
    
    // 清理旧场景
    if (sceneRef?.current) {
      const oldScene = sceneRef.current
      while (oldScene.children.length > 0) {
        const child = oldScene.children[0]
        oldScene.remove(child)
        if (child instanceof THREE.Mesh || child instanceof THREE.LineSegments) {
          if (child.geometry) child.geometry.dispose()
          if (child.material) {
            if (Array.isArray(child.material)) {
              child.material.forEach((mat: any) => mat.dispose())
            } else {
              child.material.dispose()
            }
          }
        }
      }
    }
    
    // 创建新scene并立即替换
    const scene = new THREE.Scene()
    sceneRef!.current = scene
    setRenderCompleted(false)

    const renderer = getRenderer(domRef)
    if (!renderer) {
      return
    }

    // --------------- timer query ---------------
    const startWithoutGlQuery = Date.now()
    const gl = renderer.getContext() as WebGL2RenderingContext
    const ext = gl.getExtension('EXT_disjoint_timer_query_webgl2')
    const query = gl.createQuery()
    gl.beginQuery(ext.TIME_ELAPSED_EXT, query)
    const camera = getCamera(domRef)
    
    // 添加内置坐标轴辅助器 (红:X, 绿:Y, 蓝:Z)
    const axesHelper = new THREE.AxesHelper(1)
    scene.add(axesHelper)

    rendererRef!.current = renderer
    cameraRef!.current = camera

    const gui = new GUI()
    let controls: OrbitControls | null = null
    
    // 存储 GUI 实例以便清理
    const guiRef = { current: gui }

    // 高亮
    const domainMeshRefsRef: { current: Record<number, THREE.Group> | null } = { current: null }
    let highlightState: { group: THREE.Group; line: THREE.LineSegments } | null = null

    const removeHighlight = () => {
      if (!highlightState) return
      const { group, line } = highlightState
      group.remove(line)
      line.geometry.dispose()
      ;(line.material as THREE.Material).dispose()
      highlightState = null
    }

    const setHighlightedDomainId = (domainId: number | null) => {
      const refs = domainMeshRefsRef.current
      const group = domainId != null && refs ? refs[domainId] : null

      removeHighlight()

      if (group && group.parent) {
        group.updateMatrixWorld(true)
        const worldBox = new THREE.Box3().setFromObject(group)
        const inv = new THREE.Matrix4().copy(group.matrixWorld).invert()
        worldBox.applyMatrix4(inv)
        const size = worldBox.getSize(new THREE.Vector3())
        const center = worldBox.getCenter(new THREE.Vector3())
        const boxGeom = new THREE.BoxGeometry(size.x, size.y, size.z)
        const edges = new THREE.EdgesGeometry(boxGeom)
        boxGeom.dispose()
        const mat = new THREE.LineBasicMaterial({
          color: 0x00e5ff,
          depthTest: false,
          transparent: true,
          opacity: 0.95,
        })
        const line = new THREE.LineSegments(edges, mat)
        line.position.copy(center)
        line.renderOrder = 999
        group.add(line)
        highlightState = { group, line }
      }
      render()
    }

    let isFirstRender = true
    const render = () => {
      if (!renderer || !scene || !camera) return
      
      if (isFirstRender) {
        isFirstRender = false
        renderer.render(scene, camera)
        gl.endQuery(ext.TIME_ELAPSED_EXT)

        const getResult = () => {
          const disjoint = gl.getParameter(ext.GPU_DISJOINT_EXT)
          const available = gl.getQueryParameter(
            query,
            gl.QUERY_RESULT_AVAILABLE,
          )
          if (available && !disjoint) {
            const elapsedNanos = gl.getQueryParameter(query, gl.QUERY_RESULT)
            const renderDuration =
              Date.now() - startWithoutGlQuery + elapsedNanos / 1000 / 1000
            setRenderDuration(renderDuration)
            setDataHandleDuration(dataHandleDuration.current)
            setRenderCompleted(true)
            
            // 先输出分析用时
            if (analysisDuration > 0) {
              const analysisDurationSec = analysisDuration / 1000
              let analysisTimeString: string
              if (analysisDurationSec < 1) {
                analysisTimeString = `${Math.round(analysisDuration)}ms`
              } else if (analysisDurationSec < 60) {
                analysisTimeString = `${analysisDurationSec.toFixed(2)}s`
              } else {
                const minutes = Math.floor(analysisDurationSec / 60)
                const seconds = (analysisDurationSec % 60).toFixed(2)
                analysisTimeString = `${minutes}min ${seconds}s`
              }
              console.log(`分析用时 ${analysisTimeString}`)
            }
            
            // 再输出渲染用时
            const renderDurationSec = renderDuration / 1000
            let timeString: string
            if (renderDurationSec < 1) {
              timeString = `${Math.round(renderDuration)}ms`
            } else if (renderDurationSec < 60) {
              timeString = `${renderDurationSec.toFixed(2)}s`
            } else {
              const minutes = Math.floor(renderDurationSec / 60)
              const seconds = (renderDurationSec % 60).toFixed(2)
              timeString = `${minutes}min ${seconds}s`
            }
            console.log(`渲染用时 ${timeString}`)
            
            gl.deleteQuery(query)
          } else {
            setTimeout(getResult)
          }
        }
        getResult()
      } else {
        renderer.render(scene, camera)
      }
    }
    renderRef!.current = render

    // 创建 Mesh 的辅助函数
    const createPartitionMesh = (index: number, partition: any, transform: any) => {
      const partitionInstance = new NodeMesh(
        partition.node,
        partition.tetra,
        '0',
        partition.bcmap,
      )
      
      if (!partitionInstance.$invalid) return null
      
      const surfaceGeometry = partitionInstance.getSurfaceTetraMesh()
      if (!surfaceGeometry) return null
      
      if (!surfaceGeometry.attributes.normal) {
        surfaceGeometry.computeVertexNormals()
      }
      
      const color = new THREE.Color(
        allCommonColors[index % allCommonColors.length],
      )
      
      // 创建显示面的 mesh
      const faceMesh = new THREE.Mesh(
        surfaceGeometry,
        new THREE.MeshBasicMaterial({ 
          color, 
          wireframe: false,
          side: THREE.DoubleSide
        })
      )

      // 创建显示线框的 mesh（显示所有边）
      const wireframeMesh = new THREE.Mesh(
        surfaceGeometry.clone(),
        new THREE.MeshBasicMaterial({ 
          color: 0x777777,
          wireframe: true,
          side: THREE.DoubleSide
        })
      )

      // 创建组，包含面和线框
      const group = new THREE.Group()
      group.add(faceMesh)
      group.add(wireframeMesh)

      // 应用变换
      group.position.set(transform.pos.x, transform.pos.y, transform.pos.z)
      group.rotation.set(
        THREE.MathUtils.degToRad(transform.rot.x),
        THREE.MathUtils.degToRad(transform.rot.y),
        THREE.MathUtils.degToRad(transform.rot.z)
      )
      return group
    }

    const updateSceneBounds = () => {
      const box = new THREE.Box3()
      let hasGeo = false
      
      // 递归函数：收集所有 Mesh 和 LineSegments 的边界
      const collectBounds = (obj: THREE.Object3D) => {
        if (obj instanceof THREE.Mesh || obj instanceof THREE.LineSegments) {
          const geom = obj.geometry
          if (geom) {
            geom.computeBoundingBox()
            if (geom.boundingBox) {
              const worldMin = geom.boundingBox.min.clone()
              const worldMax = geom.boundingBox.max.clone()
              worldMin.applyMatrix4(obj.matrixWorld)
              worldMax.applyMatrix4(obj.matrixWorld)
              box.expandByPoint(worldMin)
              box.expandByPoint(worldMax)
              hasGeo = true
            }
          }
        }
        obj.children.forEach(child => collectBounds(child))
      }
      
      scene.children.forEach(c => collectBounds(c))
      
      if (hasGeo) {
        const center = box.getCenter(new THREE.Vector3())
        const size = box.getSize(new THREE.Vector3())
        const maxDim = Math.max(size.x, size.y, size.z)
        
        // 优化的显示逻辑：根据阵列大小计算合适的距离倍数
        let distanceMultiplier = 2.5 // 默认距离倍数
        
        if (antennaArray) {
          const n = antennaArray.n
          if (n <= 5) {
            distanceMultiplier = 1.8 - (n - 3) * 0.05 // 3x3: 1.8, 4x4: 1.75, 5x5: 1.7
          } else if (n <= 10) {
            distanceMultiplier = 1.7 - (n - 5) * 0.12 // 6x6: 1.58, 9x9: 1.22, 10x10: 1.1
          } else if (n <= 20) {
            distanceMultiplier = 2.05 - (n - 10) * 0.08 // 15x15: 1.55, 20x20: 1.15
          } else {
            distanceMultiplier = Math.max(1.0, 1.15 - (n - 20) * 0.015) // 30x30: 1.0
          }
        }
        
        const distance = maxDim * distanceMultiplier
        
        // 动态调整坐标轴长度（保持与距离成比例）
        axesHelper.scale.setScalar(maxDim * 1.2)
        
        camera.position.set(center.x + distance, center.y + distance, center.z + distance)
        if (!controls) {
          controls = new OrbitControls(camera, renderer.domElement)
          controls.addEventListener('change', render)
        }
        controls.target.copy(center)
        controls.update()
      }
    }

    // 如果有 partitions，显示所有 partition（但优先处理antennaArray）
    if (partitions && partitions.partitions.length > 0 && !antennaArray) {
      createPartitionsGUI(gui, scene, axesHelper, partitions, createPartitionMesh, render)
      // 非天线阵列模式，延迟更新边界
      setTimeout(() => {
        updateSceneBounds()
      }, 100)
    } else if (antennaArray) {
      // 天线阵列显示逻辑：mesh创建完成后立即更新边界；传入 domainMeshRefsRef 与 setHighlightedDomainId，感觉有问题
      createAntennaArrayGUI(gui, scene, axesHelper, antennaArray, render, () => {
        updateSceneBounds()
        render()
      }, {
        domainMeshRefsRef,
        setHighlightedDomainId,
      })
    } else {
      // 原始网格显示逻辑
      createBasicMeshGUI(gui, scene, axesHelper, instance, render)
      setTimeout(() => {
        updateSceneBounds()
      }, 100)
    }
    
    if (!controls) {
      controls = new OrbitControls(camera, renderer.domElement)
      controls.addEventListener('change', render)
      controls.update()
    }

    render()

    return () => {
      removeHighlight()
      // 清理 controls
      if (controls) {
        controls.removeEventListener('change', render)
        controls.dispose()
        controls = null
      }
      // 清理 GUI - 先销毁实例，再移除DOM
      if (guiRef.current) {
        try {
          // 检查GUI的DOM元素是否还在文档中
          const guiDom = guiRef.current.domElement
          if (guiDom && guiDom.parentNode) {
            guiRef.current.destroy()
          }
        } catch (e) {
          // 忽略清理错误
        }
        guiRef.current = null as any
      }
      // 确保清理 DOM 中的 GUI 元素
      const oldGui = document.querySelector('.lil-gui')
      if (oldGui && oldGui.parentNode) {
        try {
          oldGui.remove()
        } catch (e) {
          // 忽略移除错误
        }
      }
    }
  }, [instance, partitions, antennaArray])

  const key = partitions
    ? `partitions_${partitions.partitions.length}`
    : antennaArray
    ? `antenna_${antennaArray.n}x${antennaArray.n}`
    : nodeStr

  return <div key={key} className="w-full h-full" ref={domRef} />
})

export default ThreeModel
