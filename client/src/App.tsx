import { useRef, useState } from 'react'
import * as THREE from 'three'
import { SidebarProvider } from '@/components/ui/sidebar'
import { AppSidebar } from '@/components/app-sidebar'
import { Toaster } from '@/components/ui/sonner'
import './App.css'
import ThreeModel from './components/ThreeModel'
import { ModelContext } from './context/model'
import useFileStore from './store/file'
import { NodeMesh } from './lib/three'
import { VoidFunction } from './constants'
import Simulation from './components/Simulation'
import Header from './components/Header'
import { EmbeddedHtmlPanel } from './components/EmbeddedHtmlPanel'
import { TooltipProvider } from './components/ui/tooltip'

function App() {
  const rendererRef = useRef<THREE.WebGLRenderer>()
  const sceneRef = useRef<THREE.Scene>()
  const cameraRef = useRef<THREE.PerspectiveCamera>()
  const renderRef = useRef(VoidFunction)
  const name = useFileStore('name')
  const [instance, setInstance] = useState<NodeMesh>()

  return (
    <ModelContext.Provider
      value={{
        rendererRef,
        sceneRef,
        cameraRef,
        instance,
        setInstance,
        renderRef,
        getCamera: () => cameraRef.current,
        getScene: () => sceneRef.current,
        getRenderer: () => rendererRef.current,
      }}
    >
      <TooltipProvider>
        <SidebarProvider>
          <Header />
          <AppSidebar />
          {/* 主视图区：固定左右对半分栏（不可拖动/移动） */}
          <div
            className="fixed top-16 bottom-36 right-0 z-0 flex"
            style={{ left: 'var(--sidebar-width)' }}
          >
            <div className="w-1/2 h-full min-w-0">
              <EmbeddedHtmlPanel />
            </div>
            <div className="w-1/2 h-full min-w-0 bg-black/0">
              <ThreeModel key={name} />
            </div>
          </div>
          <Simulation />
        </SidebarProvider>
        <Toaster />
      </TooltipProvider>
    </ModelContext.Provider>
  )
}

export default App
