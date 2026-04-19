import * as THREE from 'three'
import { GUI } from 'lil-gui'
import { NodeMesh } from '../lib/three'
import { allCommonColors } from '@/lib/colors'
import { eulerToThreeRotation, applyRotationMatrix } from '@/lib/utils'

// 公共样式
const getCommonStyle = () => `
  .p-folder .title { 
    display: flex !important; 
    justify-content: flex-start !important; 
    align-items: center !important; 
    gap: 6px !important; 
    padding-left: 4px !important;
  }
  .p-folder .title .name { 
    flex: none !important; 
    margin-right: 0 !important;
  }
  .p-folder .title input[type="checkbox"] { 
    margin: 0 !important;
    cursor: pointer;
    width: 14px !important;
    height: 14px !important;
    position: relative !important;
    top: 1px;
  }
  .inline-row { 
    display: flex !important; 
    align-items: center; 
    padding: 4px 10px; 
    gap: 2px;
    background: #1a1a1a;
    border-bottom: 1px solid #333;
  }
  .inline-row .label-text { flex: 0 0 35px; font-size: 0.85em; color: #ccc; }
  .inline-row .wrapper { flex: 1; display: flex; align-items: center; gap: 2px; }
  .inline-row .gui-c { flex: 1; margin: 0 !important; width: auto !important; }
  .inline-row .gui-c .name { display: none !important; }
  .inline-row .gui-c .title { display: none !important; }
  .inline-row .gui-c > .name { display: none !important; }
  .inline-row .gui-c > .title { display: none !important; }
  .inline-row .gui-c .widget { width: 100% !important; margin: 0 !important; }
  .inline-row input { 
    width: 100% !important; 
    text-align: center; 
    padding: 2px 0 !important; 
    background: #2a2a2a !important; 
    border: 1px solid #444 !important;
    color: #eee;
  }
  .bracket { color: #666; font-family: monospace; }
`

// 辅助函数：创建移动或旋转行
const addTransformRow = (
  folder: GUI,
  label: string,
  data: [number, number, number],
  placeholders: string[],
  updateFn: () => void
) => {
  const row = document.createElement('div')
  row.className = 'inline-row'
  row.innerHTML = `<div class="label-text">${label}</div><div class="bracket">(</div>`
  const wrapper = document.createElement('div')
  wrapper.className = 'wrapper'

  placeholders.forEach((p, i) => {
    const ctrl = folder.add(data, i).onChange(updateFn)
    ctrl.domElement.querySelectorAll('.name, .title').forEach((el: any) => {
      if (el) el.style.display = 'none'
    })
    const input = ctrl.domElement.querySelector('input') as HTMLInputElement
    if (input) {
      input.setAttribute('placeholder', p)
      input.type = 'number'
      if (data[i] === 0) {
        setTimeout(() => {
          if (input.value === '0') input.value = ''
        }, 0)
      }
    }
    wrapper.appendChild(ctrl.domElement)
    if (i < 2) wrapper.insertAdjacentHTML('beforeend', '<div class="bracket">,</div>')
  })
  wrapper.insertAdjacentHTML('beforeend', '<div class="bracket">)</div>')
  row.appendChild(wrapper)

  const childrenContainer = folder.domElement.querySelector('.children')
  if (childrenContainer) childrenContainer.appendChild(row)
}

// 创建Partitions GUI
export const createPartitionsGUI = (
  gui: GUI,
  scene: THREE.Scene,
  axesHelper: THREE.AxesHelper,
  partitions: any,
  createPartitionMesh: (index: number, partition: any, transform: any) => THREE.Mesh | null,
  render: () => void
) => {
  const style = document.createElement('style')
  style.innerHTML = getCommonStyle()
  document.head.appendChild(style)

  const guiActions: Record<string, boolean> = { axes: true }
  const transforms: Record<string, { pos: [number, number, number], rot: [number, number, number] }> = {}
  const gcObject: Record<string, null | THREE.Mesh> = {}
  const controllers: any[] = []
  let selectAllCheckbox: HTMLInputElement | null = null

  gui.add(guiActions, 'axes').name('显示坐标轴').onChange(v => {
    axesHelper.visible = v
    render()
  })

  // 添加一键重置按钮
  const resetAll = () => {
    for (let i = 0; i < partitions.partitions.length; i++) {
      const k = `partition_${i}`
      transforms[k].pos[0] = 0
      transforms[k].pos[1] = 0
      transforms[k].pos[2] = 0
      transforms[k].rot[0] = 0
      transforms[k].rot[1] = 0
      transforms[k].rot[2] = 0
      if (gcObject[k]) {
        gcObject[k]!.position.set(0, 0, 0)
        gcObject[k]!.rotation.set(0, 0, 0)
      }
    }
    gui.domElement.querySelectorAll('.inline-row input').forEach((input: any) => {
      if (input.type === 'number') input.value = ''
    })
    render()
  }
  gui.add({ reset: resetAll }, 'reset').name('重置所有位置')

  const updateSelectAllState = () => {
    const all = Object.keys(guiActions).filter(k => k.startsWith('partition_')).every(k => guiActions[k])
    if (selectAllCheckbox) selectAllCheckbox.checked = all
  }

  for (let index = 0; index < partitions.partitions.length; index++) {
    const partition = partitions.partitions[index]
    const key = `partition_${index}`
    guiActions[key] = true
    transforms[key] = { pos: [0, 0, 0], rot: [0, 0, 0] }

    const mesh = createPartitionMesh(index, partition, { pos: { x: 0, y: 0, z: 0 }, rot: { x: 0, y: 0, z: 0 } })
    if (mesh) {
      gcObject[key] = mesh
      scene.add(mesh)
    }

    const folder = gui.addFolder(`分区 ${index}`).close()
    folder.domElement.classList.add('p-folder')

    const showCtrl = folder.add(guiActions, key).name('显示').onChange(v => {
      if (v) {
        if (!gcObject[key]) {
          gcObject[key] = createPartitionMesh(index, partition, {
            pos: { x: transforms[key].pos[0], y: transforms[key].pos[1], z: transforms[key].pos[2] },
            rot: { x: transforms[key].rot[0], y: transforms[key].rot[1], z: transforms[key].rot[2] }
          })
        }
        if (gcObject[key]) scene.add(gcObject[key]!)
      } else if (gcObject[key]) {
        scene.remove(gcObject[key]!)
      }
      updateSelectAllState()
      render()
    })
    showCtrl.domElement.style.display = 'none'

    const title = folder.domElement.querySelector('.title')
    if (title) {
      const cb = document.createElement('input')
      cb.type = 'checkbox'
      cb.className = 'title-checkbox'
      cb.checked = guiActions[key]
      cb.addEventListener('change', (e) => {
        const checked = (e.target as HTMLInputElement).checked
        showCtrl.setValue(checked)
      })
      title.appendChild(cb)
    }

    addTransformRow(folder, '移动', transforms[key].pos, ['x', 'y', 'z'], () => {
      if (gcObject[key]) {
        gcObject[key]!.position.set(...transforms[key].pos)
        render()
      }
    })
    addTransformRow(folder, '旋转', transforms[key].rot, ['θ', 'ψ', 'φ'], () => {
      if (gcObject[key]) {
        const r = transforms[key].rot
        gcObject[key]!.rotation.set(
          THREE.MathUtils.degToRad(r[0]),
          THREE.MathUtils.degToRad(r[1]),
          THREE.MathUtils.degToRad(r[2])
        )
        render()
      }
    })
    controllers.push(showCtrl)
  }

  setTimeout(() => {
    const title = gui.domElement.querySelector('.title') as HTMLElement
    if (title) {
      const cb = document.createElement('input')
      cb.type = 'checkbox'
      cb.checked = true
      cb.style.marginLeft = '8px'
      cb.addEventListener('change', (e) => {
        const checked = (e.target as HTMLInputElement).checked
        for (let i = 0; i < partitions.partitions.length; i++) {
          const k = `partition_${i}`
          guiActions[k] = checked
          controllers[i].updateDisplay()
          const f = gui.domElement.querySelectorAll('.p-folder')[i]
          const sf = f?.querySelector('.title input[type="checkbox"]') as HTMLInputElement
          if (sf) sf.checked = checked
          if (checked) {
            if (!gcObject[k]) {
              gcObject[k] = createPartitionMesh(i, partitions.partitions[i], {
                pos: { x: transforms[k].pos[0], y: transforms[k].pos[1], z: transforms[k].pos[2] },
                rot: { x: transforms[k].rot[0], y: transforms[k].rot[1], z: transforms[k].rot[2] }
              })
            }
            if (gcObject[k]) scene.add(gcObject[k]!)
          } else if (gcObject[k]) {
            scene.remove(gcObject[k]!)
          }
        }
        render()
      })
      title.appendChild(cb)
      selectAllCheckbox = cb
    }
  }, 0)
}

// 天线阵列 GUI 可选：鼠标悬停右侧 domain 控件时在 3D 中高亮对应 domain
export interface AntennaArrayHoverHighlight {
  domainMeshRefsRef: { current: Record<number, THREE.Group> | null }
  setHighlightedDomainId: (id: number | null) => void
}

// 创建AntennaArray GUI
export const createAntennaArrayGUI = (
  gui: GUI,
  scene: THREE.Scene,
  axesHelper: THREE.AxesHelper,
  antennaArray: any,
  render: () => void,
  onComplete?: () => void, // 添加完成回调
  hoverHighlight?: AntennaArrayHoverHighlight
) => {
  const style = document.createElement('style')
  style.innerHTML = getCommonStyle() + `
    .domain-folder { 
      padding-left: 20px !important; 
    }
    .domain-folder .title { 
      padding-left: 20px !important; 
    }
  `
  document.head.appendChild(style)

  const guiActions: Record<string, boolean> = { axes: true }
  const transforms: Record<string, { pos: [number, number, number], rot: [number, number, number] }> = {}
  const gcObject: Record<string, null | THREE.Mesh> = {}
  const controllers: any[] = []

  gui.add(guiActions, 'axes').name('显示坐标轴').onChange(v => {
    axesHelper.visible = v
    render()
  })

  // 创建所有block（0-8）的网格实例和几何体
  const blockGeometries: Record<number, THREE.BufferGeometry> = {}
  const blockMeshes: Record<number, NodeMesh> = {} // 保存NodeMesh实例用于解析面信息
  
  // 收集所有使用的blockId
  const usedBlockIds = new Set<number>()
  antennaArray.domains.forEach((domain: any) => {
    usedBlockIds.add(domain.blockId)
  })

  // 为每个使用的block创建mesh和geometry
  for (const blockId of usedBlockIds) {
    const blockKey = `block${blockId}` as keyof typeof antennaArray
    const blockData = (antennaArray as any)[blockKey]
    
    if (!blockData) {
      console.warn(`Block ${blockId} data not found`)
      continue
    }

    const blockMesh = new NodeMesh(
      blockData.node,
      blockData.tetra,
      blockData.bc,
      blockData.bcmap,
    )

    if (!blockMesh.$invalid) {
      console.warn(`Block ${blockId} mesh is invalid`)
      continue
    }

    const geometry = blockMesh.getSurfaceTetraMesh()
    if (!geometry) {
      console.warn(`Block ${blockId} geometry is null`)
      continue
    }

    blockGeometries[blockId] = geometry
    blockMeshes[blockId] = blockMesh // 保存NodeMesh实例
  }

  // 检查是否有有效的geometry
  if (Object.keys(blockGeometries).length === 0) {
    console.error('No valid block geometries found')
    return
  }

  // 为每个 block 分配颜色
  const blockColors: Record<number, string> = {}
  antennaArray.domains.forEach((domain: any) => {
    if (!blockColors[domain.blockId]) {
      blockColors[domain.blockId] = allCommonColors[domain.blockId % allCommonColors.length]
    }
  })

  // 创建domain mesh的辅助函数（按边界分组）
  const createDomainMesh = (domain: any, transform: any, blockMesh: NodeMesh, boundaryMap: Record<string, string>) => {
    const blockId = domain.blockId
    const color = new THREE.Color(blockColors[blockId])
    
    // 创建主Group，包含所有边界的mesh和线框
    const group = new THREE.Group()
    group.userData.domainId = domain.id
    group.userData.blockId = domain.blockId
    
    // 存储每个边界对应的mesh，用于后续控制显示/隐藏
    const boundaryMeshes: Record<string, THREE.Mesh> = {}
    
    const totalPhi = (domain.phi || 0) + transform.rot[0]
    const totalTheta = (domain.theta || 0) + transform.rot[1]
    const totalPsi = (domain.psi || 0) + transform.rot[2]
    
    const rotatedNodes = new Float32Array(blockMesh.nodes.length)
    for (let i = 0; i < blockMesh.nodes.length; i += 3) {
      const x = blockMesh.nodes[i]
      const y = blockMesh.nodes[i + 1]
      const z = blockMesh.nodes[i + 2]
      const rotated = applyRotationMatrix(
        x,
        y,
        z,
        totalPsi,
        totalTheta,
        totalPhi
      )
      rotatedNodes[i] = rotated.x
      rotatedNodes[i + 1] = rotated.y
      rotatedNodes[i + 2] = rotated.z
    }
    
    // 为每个边界创建mesh
    Object.keys(blockMesh.markNodeMap).forEach(boundaryId => {
      const boundaryName = boundaryMap[boundaryId]
      if (!boundaryName) {
        return
      }
      
      const faceIndices = blockMesh.markNodeMap[boundaryId] || []
      if (faceIndices.length === 0) {
        return
      }
      
      // 创建该边界的geometry，使用旋转后的顶点坐标
      const faceGeometry = new THREE.BufferGeometry()
      faceGeometry.setAttribute(
        'position',
        new THREE.Float32BufferAttribute(rotatedNodes, 3)
      )
      faceGeometry.setIndex(faceIndices)
      faceGeometry.computeVertexNormals()
      
      // 创建该边界的mesh（面）
      const boundaryMesh = new THREE.Mesh(
        faceGeometry,
        new THREE.MeshBasicMaterial({
          color,
          wireframe: false,
          side: THREE.DoubleSide
        })
      )
      boundaryMesh.userData.domainId = domain.id
      boundaryMesh.userData.blockId = domain.blockId
      
      // 创建该边界的线框mesh
      const wireframeMesh = new THREE.Mesh(
        faceGeometry.clone(),
        new THREE.MeshBasicMaterial({
          color: 0x777777,
          wireframe: true,
          side: THREE.DoubleSide
        })
      )
      wireframeMesh.userData.domainId = domain.id
      wireframeMesh.userData.blockId = domain.blockId
      
      // 创建该边界的Group
      const boundaryGroup = new THREE.Group()
      boundaryGroup.userData.domainId = domain.id
      boundaryGroup.userData.blockId = domain.blockId
      boundaryGroup.add(boundaryMesh)
      boundaryGroup.add(wireframeMesh)
      
      // 存储边界mesh引用，用于控制显示/隐藏
      boundaryMeshes[boundaryName] = boundaryGroup as any
      
      group.add(boundaryGroup)
    })

    group.position.set(
      domain.dx + transform.pos[0],
      domain.dy + transform.pos[1],
      domain.dz + transform.pos[2]
    )
    
    // 将边界mesh引用存储到group上，方便后续访问
    ;(group as any).boundaryMeshes = boundaryMeshes
    
    return group
  }

  // 按blockId分组domains
  const domainsByBlock: Record<number, any[]> = {}
  antennaArray.domains.forEach((domain: any) => {
    if (!domainsByBlock[domain.blockId]) {
      domainsByBlock[domain.blockId] = []
    }
    domainsByBlock[domain.blockId].push(domain)
  })

  // 先初始化所有domain的transforms
  antennaArray.domains.forEach((domain: any) => {
    const domainKey = `domain_${domain.id}`
    if (!transforms[domainKey]) {
      transforms[domainKey] = { pos: [0, 0, 0], rot: [0, 0, 0] }
    }
  })

  // 第一步：读取所有block的bc文件，收集所有唯一的边界名字
  const allBoundaryNames = new Set<string>()
  const blockBoundaryMaps: Record<number, Record<string, string>> = {} // blockId -> { 边界编号 -> 边界名字 }
  
  for (const blockId of usedBlockIds) {
    const blockMesh = blockMeshes[blockId]
    if (!blockMesh) continue
    
    // blockMesh.bc 存储的是：边界编号 -> 边界名字
    blockBoundaryMaps[blockId] = blockMesh.bc || {}
    
    // 收集所有边界名字：从markNodeMap的键对应的bc值中收集
    if (blockMesh.bc && blockMesh.markNodeMap) {
      Object.keys(blockMesh.markNodeMap).forEach(boundaryId => {
        const boundaryName = blockMesh.bc[boundaryId]
        if (boundaryName) {
          allBoundaryNames.add(boundaryName)
        }
      })
    }
  }
  
  // 第二步：收集所有边界名字
  const boundaryNames: string[] = Array.from(allBoundaryNames).sort()
  
  // 存储domain mesh的引用，用于后续控制边界显示
  // 结构：domainId -> domain mesh Group
  const domainMeshRefs: Record<number, THREE.Group> = {}

  // 面的显示状态：边界名字 -> boolean
  const faceVisibility: Record<string, boolean> = {}
  boundaryNames.forEach(boundaryName => {
    faceVisibility[boundaryName] = true // 默认全部勾选
  })

  // 更新面的显示状态函数
  const updateFaceVisibility = (boundaryName: string, visible: boolean) => {
    faceVisibility[boundaryName] = visible
    
    // 遍历所有domain mesh，控制对应边界的显示/隐藏
    Object.keys(domainMeshRefs).forEach(domainIdStr => {
      const domainId = parseInt(domainIdStr)
      const domainKey = `domain_${domainId}`
      const domainMesh = domainMeshRefs[domainId]
      
      if (!domainMesh) {
        return
      }
      
      // 检查domain是否可见
      const isDomainVisible = guiActions[domainKey] !== false
      
      // 获取domain对应的block
      const domain = antennaArray.domains.find((d: any) => d.id === domainId)
      if (!domain) {
        return
      }
      
      const blockKey = `block_${domain.blockId}`
      const isBlockVisible = guiActions[blockKey] !== false
      
      // 获取该domain mesh中对应边界的mesh
      const boundaryMeshes = (domainMesh as any).boundaryMeshes
      if (!boundaryMeshes || !boundaryMeshes[boundaryName]) {
        return
      }
      
      const boundaryMesh = boundaryMeshes[boundaryName]
      
      if (isDomainVisible) {
        boundaryMesh.visible = visible
      } else {
        boundaryMesh.visible = false
      }
    })
    
    render()
  }

  // 将面的信息存储到全局，供左侧栏使用
  // 创建面的显示名称映射（直接使用边界名字）
  const faceDisplayNames: Record<string, string> = {}
  boundaryNames.forEach((boundaryName) => {
    faceDisplayNames[boundaryName] = boundaryName
  })

  const blockSelectAllCheckboxes: Record<number, HTMLInputElement | null> = {}
  const domainControllers: Record<string, any> = {}

  let updateGlobalSelectAllState: () => void
  const updateBlockSelectAllState = (bid: number) => {
    const all = domainsByBlock[bid].every((d: any) => guiActions[`domain_${d.id}`])
    if (blockSelectAllCheckboxes[bid]) {
      blockSelectAllCheckboxes[bid]!.checked = all
    }
    if (updateGlobalSelectAllState) {
      updateGlobalSelectAllState()
    }
  }

  const allBlockIds = Object.keys(domainsByBlock).map(Number).sort((a, b) => a - b)
  
  for (const blockId of allBlockIds) {
    if (!domainsByBlock[blockId] || domainsByBlock[blockId].length === 0) continue

    const blockKey = `block_${blockId}`
    guiActions[blockKey] = true

    const blockFolder = gui.addFolder(`Block ${blockId}`).close()
    blockFolder.domElement.classList.add('p-folder')

    const blockShowCtrl = blockFolder.add(guiActions, blockKey).name('显示').onChange(v => {
      domainsByBlock[blockId].forEach((domain: any) => {
        const domainKey = `domain_${domain.id}`
        const domainFolder = blockFolder.domElement.querySelector(`[data-domain-id="${domain.id}"]`)
        const domainCb = domainFolder?.querySelector('.title input[type="checkbox"]') as HTMLInputElement
        if (domainCb && domainCb.checked !== v) {
          domainCb.checked = v
          domainCb.dispatchEvent(new Event('change', { bubbles: true }))
        }
      })
      // 更新该block相关的面的显示状态
      boundaryNames.forEach(boundaryName => {
        updateFaceVisibility(boundaryName, faceVisibility[boundaryName])
      })
      // 更新所有边界的显示状态（因为block的显示状态改变了）
      boundaryNames.forEach(boundaryName => {
        updateFaceVisibility(boundaryName, faceVisibility[boundaryName])
      })
      updateBlockSelectAllState(blockId)
      render()
    })
    blockShowCtrl.domElement.style.display = 'none'

    const blockTitle = blockFolder.domElement.querySelector('.title')
    if (blockTitle) {
      const cb = document.createElement('input')
      cb.type = 'checkbox'
      cb.className = 'title-checkbox'
      cb.checked = guiActions[blockKey]
      cb.addEventListener('click', (e) => {
        e.stopPropagation()
      })
      cb.addEventListener('change', (e) => {
        e.stopPropagation()
        const checked = (e.target as HTMLInputElement).checked
        blockShowCtrl.setValue(checked)
      })
      blockTitle.appendChild(cb)
      blockSelectAllCheckboxes[blockId] = cb
    }

    // 为每个domain创建子项
    domainsByBlock[blockId].forEach((domain: any) => {
      const domainKey = `domain_${domain.id}`
      guiActions[domainKey] = true
      transforms[domainKey] = { pos: [0, 0, 0], rot: [0, 0, 0] }

      const blockMesh = blockMeshes[blockId]
      const boundaryMap = blockBoundaryMaps[blockId]
      if (!blockMesh || !boundaryMap) {
        console.warn(`Failed to get blockMesh or boundaryMap for domain ${domain.id} with blockId ${domain.blockId}`)
        return
      }

      const domainMesh = createDomainMesh(domain, transforms[domainKey], blockMesh, boundaryMap)
      if (!domainMesh) {
        console.warn(`Failed to create mesh for domain ${domain.id} with blockId ${domain.blockId}`)
        return
      }
      gcObject[domainKey] = domainMesh
      domainMeshRefs[domain.id] = domainMesh // 存储domain mesh引用
      scene.add(domainMesh)

      const domainFolder = blockFolder.addFolder(`domain ${domain.id}`).close()
      domainFolder.domElement.classList.add('p-folder')
      domainFolder.domElement.classList.add('domain-folder')
      domainFolder.domElement.setAttribute('data-domain-id', domain.id.toString())

      // 鼠标在右侧该 domain 控件上悬停时在 3D 中高亮对应 domain；锁定高亮（移开不取消，只有悬停到另一 domain 才切换）
      if (hoverHighlight) {
        const { setHighlightedDomainId } = hoverHighlight
        domainFolder.domElement.addEventListener('mouseenter', () => setHighlightedDomainId(domain.id))
      }

      const domainShowCtrl = domainFolder.add(guiActions, domainKey).name('显示').onChange(v => {
        if (v) {
          if (!gcObject[domainKey]) {
            const blockMesh = blockMeshes[blockId]
            const boundaryMap = blockBoundaryMaps[blockId]
            if (blockMesh && boundaryMap) {
              const mesh = createDomainMesh(domain, transforms[domainKey], blockMesh, boundaryMap)
              if (mesh) {
                gcObject[domainKey] = mesh
                domainMeshRefs[domain.id] = mesh
                scene.add(mesh)
              }
            }
          } else {
            const mesh = gcObject[domainKey]!
            if (!scene.children.includes(mesh)) {
              scene.add(mesh)
            }
            mesh.visible = true
          }
        } else if (gcObject[domainKey]) {
          const mesh = gcObject[domainKey]!
          if (scene.children.includes(mesh)) {
            scene.remove(mesh)
          }
        }
        boundaryNames.forEach(boundaryName => {
          updateFaceVisibility(boundaryName, faceVisibility[boundaryName])
        })
        updateBlockSelectAllState(blockId)
        updateGlobalSelectAllState()
        render()
      })
      domainShowCtrl.domElement.style.display = 'none'
      domainControllers[domainKey] = domainShowCtrl

      const domainTitle = domainFolder.domElement.querySelector('.title')
      if (domainTitle) {
        const cb = document.createElement('input')
        cb.type = 'checkbox'
        cb.className = 'title-checkbox'
        cb.checked = guiActions[domainKey]
        cb.addEventListener('click', (e) => {
          e.stopPropagation()
        })
        cb.addEventListener('change', (e) => {
          e.stopPropagation()
          const checked = (e.target as HTMLInputElement).checked
          domainShowCtrl.setValue(checked)
        })
        domainTitle.appendChild(cb)
      }

      addTransformRow(domainFolder, '平移', transforms[domainKey].pos, ['x', 'y', 'z'], () => {
        if (gcObject[domainKey]) {
          gcObject[domainKey]!.position.set(
            domain.dx + transforms[domainKey].pos[0],
            domain.dy + transforms[domainKey].pos[1],
            domain.dz + transforms[domainKey].pos[2]
          )
        }
        render()
      })
      addTransformRow(domainFolder, '旋转', transforms[domainKey].rot, ['φ', 'θ', 'ψ'], () => {
        if (gcObject[domainKey]) {
          const blockMesh = blockMeshes[blockId]
          const boundaryMap = blockBoundaryMaps[blockId]
          if (blockMesh && boundaryMap) {
            scene.remove(gcObject[domainKey]!)
            const newMesh = createDomainMesh(domain, transforms[domainKey], blockMesh, boundaryMap)
            if (newMesh) {
              gcObject[domainKey] = newMesh
              domainMeshRefs[domain.id] = newMesh
              scene.add(newMesh)
            }
          }
        }
        render()
      })
      controllers.push(domainShowCtrl)
    })
  }
  
  // 在所有block和domain的guiActions设置完成后，初始化面的显示
  // 将面的信息存储到window对象，供左侧栏访问
  const wrappedUpdateFaceVisibility = (boundaryName: string, visible: boolean) => {
    updateFaceVisibility(boundaryName, visible)
  }
  
  if (hoverHighlight) {
    hoverHighlight.domainMeshRefsRef.current = domainMeshRefs
  }

  ;(window as any).antennaArrayFaceData = {
    faceNames: boundaryNames, // 使用边界名字列表
    faceDisplayNames,
    faceVisibility,
    updateFaceVisibility: wrappedUpdateFaceVisibility,
    guiActions, // 用于检查block和domain的显示状态
  }
  
  window.dispatchEvent(new CustomEvent('antennaArrayFaceDataUpdated'))
  
  // 初始化时添加所有面的mesh到场景（默认全部勾选）
  // 延迟执行，确保所有guiActions都已设置
  setTimeout(() => {
    boundaryNames.forEach((boundaryName) => {
      updateFaceVisibility(boundaryName, true)
    })
  }, 0)

  // 添加一键重置按钮
  const resetAll = () => {
    antennaArray.domains.forEach((domain: any) => {
      const domainKey = `domain_${domain.id}`
      transforms[domainKey].pos[0] = 0
      transforms[domainKey].pos[1] = 0
      transforms[domainKey].pos[2] = 0
      transforms[domainKey].rot[0] = 0
      transforms[domainKey].rot[1] = 0
      transforms[domainKey].rot[2] = 0
      if (gcObject[domainKey]) {
        const blockMesh = blockMeshes[domain.blockId]
        const boundaryMap = blockBoundaryMaps[domain.blockId]
        if (blockMesh && boundaryMap) {
          scene.remove(gcObject[domainKey]!)
          const newMesh = createDomainMesh(domain, transforms[domainKey], blockMesh, boundaryMap)
          if (newMesh) {
            gcObject[domainKey] = newMesh
            domainMeshRefs[domain.id] = newMesh
            scene.add(newMesh)
          }
        }
      }
    })
    gui.domElement.querySelectorAll('.inline-row input').forEach((input: any) => {
      if (input.type === 'number') {
        input.value = ''
        const changeEvent = new Event('change', { bubbles: true })
        input.dispatchEvent(changeEvent)
      }
    })
    render()
  }
  gui.add({ reset: resetAll }, 'reset').name('重置所有位置')

  // 添加总的全选按钮
  let globalSelectAllCheckbox: HTMLInputElement | null = null
  updateGlobalSelectAllState = () => {
    const allBlocks = Object.keys(domainsByBlock).every(blockId => {
      const bid = parseInt(blockId)
      return domainsByBlock[bid].every((d: any) => guiActions[`domain_${d.id}`])
    })
    if (globalSelectAllCheckbox) {
      globalSelectAllCheckbox.checked = allBlocks
    }
  }

  setTimeout(() => {
    const title = gui.domElement.querySelector('.title') as HTMLElement
    if (title) {
      const cb = document.createElement('input')
      cb.type = 'checkbox'
      cb.checked = true
      cb.style.marginLeft = '8px'
      cb.style.cursor = 'pointer'
      cb.addEventListener('change', (e) => {
        const checked = (e.target as HTMLInputElement).checked
        Object.keys(domainsByBlock).forEach(blockIdStr => {
          const blockId = parseInt(blockIdStr)
          const blockKey = `block_${blockId}`
          guiActions[blockKey] = checked

          const blockFolders = Array.from(gui.domElement.querySelectorAll('.p-folder'))
          const blockFolder = blockFolders.find((folder: any) => {
            const folderTitle = folder.querySelector('.title')
            return folderTitle && folderTitle.textContent && folderTitle.textContent.includes(`Block ${blockId}`) && !folder.classList.contains('domain-folder')
          }) as HTMLElement

          if (blockFolder) {
            const blockCb = blockFolder.querySelector('.title input[type="checkbox"]') as HTMLInputElement
            if (blockCb) blockCb.checked = checked
          }

          domainsByBlock[blockId].forEach((domain: any) => {
            const domainKey = `domain_${domain.id}`
            if (domainControllers[domainKey]) {
              domainControllers[domainKey].setValue(checked)
            }
            const domainFolder = blockFolder?.querySelector(`[data-domain-id="${domain.id}"]`)
            const domainCb = domainFolder?.querySelector('.title input[type="checkbox"]') as HTMLInputElement
            if (domainCb) domainCb.checked = checked
          })

          updateBlockSelectAllState(blockId)
        })
        updateGlobalSelectAllState()
        render()
      })
      title.appendChild(cb)
      globalSelectAllCheckbox = cb
    }
  }, 0)
  
  // 所有mesh都已添加到场景，调用完成回调
  if (onComplete) {
    // 使用微任务确保DOM更新完成
    Promise.resolve().then(() => {
      onComplete()
    })
  }
}

// 创建原始网格GUI
export const createBasicMeshGUI = (
  gui: GUI,
  scene: THREE.Scene,
  axesHelper: THREE.AxesHelper,
  instance: NodeMesh,
  render: () => void
) => {
  const guiActions: Record<string, boolean> = {
    axes: true,
    node: true,
    face: false,
  }
  gui.add(guiActions, 'axes').name('显示坐标轴').onChange((v) => {
    axesHelper.visible = v
    render()
  })
  type ActionKey = keyof typeof guiActions
  const gcObject: Record<ActionKey, null | THREE.Mesh | THREE.Group<any>> = {
    node: null,
    face: null,
  }
  function addAction(key: ActionKey, getMesh: () => THREE.Mesh | THREE.Group<any> | null, name = key) {
    if (guiActions[key]) {
      gcObject[key] ||= getMesh()
      scene.add(gcObject[key]!)
    }
    gui.add(guiActions, key).name(name).onChange((value: boolean) => {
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
  addAction('node', () => instance.getNodeMesh(), 'wireframe')
}

