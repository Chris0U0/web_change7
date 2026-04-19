import { RefObject } from 'react'
import * as THREE from 'three'
// import * as THREE from '../../assets/three-web-gpu.js'
import { ConvexGeometry, WebGL } from 'three/examples/jsm/Addons.js'
import { allCommonColors } from './colors'
import { LineRegx } from '@/constants'
import { toast } from 'sonner'

export function getRenderer(ref: RefObject<HTMLDivElement>) {
  const dom = ref.current!
  if (!dom) {
    return
  }
  
  // 清理容器中可能存在的旧 canvas 元素
  const existingCanvas = dom.querySelector('canvas')
  if (existingCanvas) {
    dom.removeChild(existingCanvas)
  }
  
  const isWebGL2Available = WebGL.isWebGL2Available()
  if (!isWebGL2Available) {
    toast.error('WebGL2 is not available')
    return
  }
  const width = dom.clientWidth || window.innerWidth
  const height = dom.clientHeight || window.innerHeight
  const aspect = width / height
  const renderer = new THREE.WebGLRenderer({ antialias: true })
  // const renderer = new THREE.WebGPURenderer({ antialias: true })
  renderer.setClearAlpha(0)
  renderer.setPixelRatio(aspect)
  renderer.setSize(width, height)
  dom.appendChild(renderer.domElement)
  renderer.domElement.style.position = 'relative'
  return renderer
}

export function getCamera(ref?: RefObject<HTMLDivElement>) {
  const dom = ref?.current
  const width = dom?.clientWidth || window.innerWidth
  const height = dom?.clientHeight || window.innerHeight
  const aspect = width / height
  // 增加远裁剪面，支持大阵列显示
  const camera = new THREE.PerspectiveCamera(45, aspect, 0.1, 100000)
  camera.position.set(100, 100, 100)
  camera.lookAt(0, 0, 0)

  return camera
}

export type NodeKey = 'volume' | 'surface' | 'edge' | 'vertex'

export type NodeMap = Record<NodeKey, number[]>

const White_Regx = /\s+/

type MarkNodeMap = Record<string, number[]>

type NodeMeshParams = string | undefined

export class NodeMesh {
  $invalid = false
  markNodeMap: MarkNodeMap = {}
  markNodeMapKeys: string[] = []
  nodes: number[] = []
  nodeIdArr: number[] = []
  bc: Record<string, string> = {}
  private tetraStr: string | undefined = undefined

  constructor(
    nodeStr: NodeMeshParams,
    tetraStr: NodeMeshParams,
    bcStr: NodeMeshParams,
    bcmapStr: NodeMeshParams,
  ) {
    if (!nodeStr || !tetraStr || !bcStr || !bcmapStr) {
      return
    }
    this.$invalid = true
    this.tetraStr = tetraStr // 保存原始字符串用于后续处理表面四面体
    
    // 读取比例尺（node文件第一行）并转换为标准单位（mm）
    const nodeLines = nodeStr.trim().split(LineRegx)
    const actualScale = parseFloat(nodeLines[0]?.trim() || '0.001')
    const standardScale = 0.001 // 标准比例尺：1mm
    const scaleFactor = actualScale / standardScale // 转换比例：将实际单位转换为mm
    
    const nodes = nodeStr.trim().split(LineRegx).slice(2)
    const tetras = tetraStr.trim().split(LineRegx).slice(1)
    // 解析bc文件：第一行是边界数量，后面每行是边界信息
    const bcLines = bcStr.trim().split(LineRegx)
    const boundaryCount = parseInt(bcLines[0]?.trim() || '0')
    // 只读取边界数量指定的行数（跳过第一行）
    const boundaryLines = bcLines.slice(1, 1 + boundaryCount)
    
    this.bc = Object.fromEntries(
      boundaryLines
        .map((item) => {
          const value = item.trim().split(White_Regx).filter(s => s.length > 0)
          if (value.length < 2) return null
          // 如果第二个单词是'port'，取第三个单词（port_1）
          if (value[1] === 'port' && value.length >= 3) {
            return [value[0], value[2]]
          }
          // 否则取第二个单词作为边界名字
          return [value[0], value[1]]
        })
        .filter((item): item is [string, string] => item !== null),
    )
    const bcmap = Object.fromEntries(
      bcmapStr
        .split(LineRegx)
        .slice(1)
        .map((item) => item.split(White_Regx)),
    )

    for (let i = 0; i < nodes.length; i++) {
      const item = nodes[i]
      if (i % 2 === 1) {
        const [x, y, z] = item.trim().split(White_Regx)
        // 应用比例尺转换，将坐标转换为标准单位（mm）
        const data = [+x * scaleFactor, +y * scaleFactor, +z * scaleFactor]
        this.nodes.push(...data)
      }
    }
    let faceIndex: number[] = []
    for (let i = 0; i < tetras.length; i++) {
      const tetra = tetras[i].trim()
      const nodeIndex = tetra.split(White_Regx)
      if (i % 2 === 1) {
        if (!faceIndex || nodeIndex.length !== 4) {
          continue
        }
        for (let i = 0; i < nodeIndex.length; i++) {
          const index = nodeIndex[i]
          if (index !== '0') {
            if (!this.markNodeMap[index]) {
              this.markNodeMap[index] = []
            }
            const start = i * 3
            this.markNodeMap[index].push(...faceIndex.slice(start, start + 3))
          }
        }
        // this.faceMap.push(...points.map(Number))
      } else {
        const nodePoint = nodeIndex.slice(1).map(Number)

        faceIndex = [
          nodePoint[1],
          nodePoint[2],
          nodePoint[3], // first face
          nodePoint[0],
          nodePoint[2],
          nodePoint[3], // second face
          nodePoint[0],
          nodePoint[1],
          nodePoint[3], // thrid face
          nodePoint[0],
          nodePoint[1],
          nodePoint[2], // four face
        ]
        this.nodeIdArr.push(...faceIndex)
      }
    }
    const finalMarkNodeMap: MarkNodeMap = {}
    for (const key in this.markNodeMap) {
      const value = this.markNodeMap[key]
      const mapKey = bcmap[key]
      if (!mapKey || !this.bc[mapKey]) {
        continue
      }
      if (!finalMarkNodeMap[mapKey]) {
        finalMarkNodeMap[mapKey] = []
      }
      finalMarkNodeMap[mapKey].push(...value)
    }
    this.markNodeMap = finalMarkNodeMap
    this.markNodeMapKeys = Object.keys(this.markNodeMap)
  }

  getNodeMesh() {
    const geometry = this.getSurfaceTetraMesh() || new THREE.BufferGeometry()
    if (!geometry.getAttribute('position')) {
      geometry.setAttribute(
        'position',
        new THREE.Float32BufferAttribute(this.nodes, 3),
      )
      geometry.setIndex(this.nodeIdArr)
      geometry.computeVertexNormals()
    }
    const mesh = new THREE.Mesh(
      geometry,
      new THREE.MeshBasicMaterial({
        color: 0x333333,
        wireframe: true,
        side: THREE.DoubleSide,
        wireframeLinewidth: 2,
      }),
    )

    return mesh
  }

  getSurfaceMesh() {
    const nodes3d = []
    const nodes = this.nodes
    for (let i = 0; i < nodes.length; i += 3) {
      nodes3d.push(new THREE.Vector3(nodes[i], nodes[i + 1], nodes[i + 2]))
    }
    const geometry = new ConvexGeometry(nodes3d)
    geometry.computeVertexNormals()
    const mesh = new THREE.Mesh(
      geometry,
      new THREE.MeshBasicMaterial({ color: 0x777777, wireframe: false }),
    )

    const edges = new THREE.EdgesGeometry(geometry)
    const edgesMaterial = new THREE.LineBasicMaterial({
      color: 0x777777,
    })
    const line = new THREE.LineSegments(edges, edgesMaterial)
    mesh.add(line)
    return mesh
  }

  getFaceMesh(key: string, color: string) {
    const geometry = new THREE.BufferGeometry()
    geometry.setAttribute(
      'position',
      new THREE.Float32BufferAttribute(this.nodes, 3),
    )
    geometry.setIndex(this.markNodeMap[key])
    geometry.computeVertexNormals()
    const material = new THREE.MeshBasicMaterial({
      side: THREE.DoubleSide,
      color: color,
      wireframe: false,
    })
    THREE.OrthographicCamera
    const mesh = new THREE.Mesh(
      geometry, // re-use the existing geometryetry
      material,
    )

    mesh.renderOrder = +key
    return mesh
  }

  getAllFaceMesh() {
    const group = new THREE.Group()
    for (let i = 0; i < this.markNodeMapKeys.length; i++) {
      const mesh = this.getFaceMesh(this.markNodeMapKeys[i], allCommonColors[i])
      group.add(mesh)
    }

    return group
  }

  getSolidMesh() {}

  // 获取只包含表面四面体的网格（用于分区网格）
  getSurfaceTetraMesh() {
    if (!this.$invalid || !this.tetraStr) {
      return null
    }
    
    // 重新解析 tetra 文件，只处理表面四面体
    const tetras = this.tetraStr.trim().split(LineRegx).slice(1)
    const surfaceFaceIndices: number[] = []
    
    let faceIndex: number[] = []
    for (let i = 0; i < tetras.length; i++) {
      const tetra = tetras[i].trim()
      // 过滤掉空字符串（处理制表符等空白字符）
      const nodeIndex = tetra.split(White_Regx).filter(s => s.length > 0)
      
      if (i % 2 === 0) {
        // 偶数行（索引为偶数）：节点索引 "0 275 503 631 610"
        if (nodeIndex.length < 5) {
          continue // 跳过格式不正确的行
        }
        const nodePoint = nodeIndex.slice(1).map(Number) // 去掉第一个0，得到 [v0, v1, v2, v3]
        // 四面体的四个面，每个面不包含对应的顶点
        // 面的顺序需要与边界标记的顺序对应
        // 通常边界标记的顺序是：面0(不含v0), 面1(不含v1), 面2(不含v2), 面3(不含v3)
        faceIndex = [
          nodePoint[1], nodePoint[2], nodePoint[3], // face 0: 不含 v0
          nodePoint[0], nodePoint[2], nodePoint[3], // face 1: 不含 v1
          nodePoint[0], nodePoint[1], nodePoint[3], // face 2: 不含 v2
          nodePoint[0], nodePoint[1], nodePoint[2], // face 3: 不含 v3
        ]
      } else {
        // 奇数行（索引为奇数）：边界标记 "0 0 0 0" 或 "0 2 0 0"
        // 边界标记的四个数字对应四面体的四个面
        // 如果某个面的标记不为0，说明这个面在表面，需要渲染
        if (nodeIndex.length < 4 || faceIndex.length !== 12) {
          faceIndex = [] // 重置并跳过
          continue
        }
        
        // 取后四个数字作为边界标记（对应四个面）
        // 边界标记行格式可能是 "0 0 0 0" 或前面有制表符，所以取后四个
        // 如果 nodeIndex 长度大于4，说明前面可能有制表符产生的空字符串或索引
        let boundaryMarks: number[]
        if (nodeIndex.length === 4) {
          // 正好4个数字，直接使用
          boundaryMarks = nodeIndex.map(Number)
        } else if (nodeIndex.length > 4) {
          // 多于4个，取后4个（去掉前面的索引或空字符串）
          boundaryMarks = nodeIndex.slice(-4).map(Number)
        } else {
          // 少于4个，跳过
          faceIndex = []
          continue
        }
        
        // 只添加边界标记不为0的面
        // faceIndex 的顺序是：[face0, face1, face2, face3]，每个面3个顶点
        // 边界标记的顺序应该对应：boundaryMarks[0] -> face0, boundaryMarks[1] -> face1, ...
        for (let faceIdx = 0; faceIdx < 4; faceIdx++) {
          if (boundaryMarks[faceIdx] !== 0) {
            // 这个面在表面，直接添加它的三个顶点索引
            // 每个三角形的三个顶点之间会自动形成三条边
            const start = faceIdx * 3
            surfaceFaceIndices.push(
              faceIndex[start],
              faceIndex[start + 1],
              faceIndex[start + 2]
            )
          }
        }
        
        faceIndex = [] // 重置
      }
    }
    
    if (surfaceFaceIndices.length === 0) {
      return null
    }
    
    const geometry = new THREE.BufferGeometry()
    geometry.setAttribute(
      'position',
      new THREE.Float32BufferAttribute(this.nodes, 3),
    )
    geometry.setIndex(surfaceFaceIndices)
    geometry.computeVertexNormals()
    
    return geometry
  }
}

/*
// ThreeModel.tsx 代码片段
    // --------------- gui ---------------
 const gui = new GUI()
 // gui 列表是否渲染
 const guiActions: Record<string, boolean> = {
   node: false,
   face: false,
 }
 type ActionKey = keyof typeof guiActions
 // 存储 mesh，由于 mesh 占的内存可能较大，所以会手动赋值为 null，方便 gc
 const gcObject: Record<ActionKey, null | THREE.Mesh | THREE.Group<any>> = {
   node: null,
   face: null,
 }
 function addAction(
   key: ActionKey,
   getMesh: () => THREE.Mesh | THREE.Group<any> | null,
   name = key,
 ) {
   if (guiActions[key]) {
     gcObject[key] ||= getMesh()
     scene.add(gcObject[key]!)
   }
   gui
     .add(guiActions, key)
     .name(name)
     .onChange((value: boolean) => {
       if (value) {
         gcObject[key] ||= getMesh()
         gcObject[key] && scene.add(gcObject[key])
       } else if (gcObject[key]) {
         scene.remove(gcObject[key])
         gcObject[key] = null
       }
       render()
     })
 }
 // 表面 face
 addAction('face', () => instance.getSurfaceMesh())
 // 所有的节点
 addAction('node', () => instance.getNodeMesh(), 'wireframe')
// --------------- controls ---------------
const raycaster = new THREE.Raycaster()
const pointer = new THREE.Vector2()
const clickedMap: Record<
  string,
  {
    opacity: number
    color: number
  }
> = {}
function clickHandler(e: WindowEventMap['click']) {
  e.stopPropagation()
  // calculate pointer position in normalized device coordinates
  // (-1 to +1) for both components

  pointer.x = (e.clientX / window.innerWidth) * 2 - 1
  pointer.y = -(e.clientY / window.innerHeight) * 2 + 1
  // update the picking ray with the camera and pointer position
  raycaster.setFromCamera(pointer, camera)

  // calculate objects intersecting the picking ray
  const intersects = raycaster.intersectObjects(scene.children, true)
  if (intersects.length > 0) {
    const intersect = intersects[0]
    const obj = intersect.object
    if ('material' in obj) {
      const material = obj.material as THREE.MeshStandardMaterial
      const uuid = obj.uuid
      const info = clickedMap[uuid]
      if (info) {
        material.color.set(info.color)
        material.opacity = info.opacity
        delete clickedMap[uuid]
      } else {
        const currentColor = material.color.getHex()
        clickedMap[uuid] = {
          color: currentColor,
          opacity: material.opacity,
        }
        material.color.set(0x333333)
        material.opacity = 1
      }
    }
    render()
  }
} */

// 1.背景（电磁仿真重要性、用途广泛、传统软件电磁仿真方式）
// 互联网时代，云，电磁仿真规模越来越带，接入网络/云计算平台，必要性（文章文献），做什么有限元的电子仿真技术迁移到web端，实现的前后端仿真系统
// 做了什么
// 2.基本理论()
// 2.1 电磁场有限元仿真流程
// 2.2 前端技术（nodejs、threejs...）
// 2.3 设计框图（）
// 3.可用功能（展示、例如微波器件、性能瓶颈，和QT比较如何如何）
// 4.总结（做了什么、展望、未来工作方向）
// 未来工作方向：cad 模型编辑、参考一下桌面软件、并行功能
