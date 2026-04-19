import { NodeMesh } from '@/lib/three'
import { createContext } from 'react'
import * as THREE from 'three'

type ModelContextFnType<T> = () => T | undefined

export interface ModelContextType {
  rendererRef:
    | React.MutableRefObject<THREE.WebGLRenderer | undefined>
    | undefined
  sceneRef: React.MutableRefObject<THREE.Scene | undefined> | undefined
  cameraRef:
    | React.MutableRefObject<THREE.PerspectiveCamera | undefined>
    | undefined
  instance: NodeMesh | undefined
  renderRef: React.MutableRefObject<() => void> | undefined
  setInstance: React.Dispatch<React.SetStateAction<NodeMesh | undefined>>
  getRenderer: ModelContextFnType<THREE.WebGLRenderer>
  getCamera: ModelContextFnType<THREE.PerspectiveCamera>
  getScene: ModelContextFnType<THREE.Scene>
}

const No = () => undefined

export const ModelContext = createContext<ModelContextType>({
  rendererRef: undefined,
  sceneRef: undefined,
  cameraRef: undefined,
  instance: undefined,
  renderRef: undefined,
  setInstance: No,
  getRenderer: No,
  getCamera: No,
  getScene: No,
})
