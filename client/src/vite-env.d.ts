/// <reference types="vite/client" />
interface Window {
  showDirectoryPicker: () => Promise<
    FileSystemDirectoryHandle & {
      values: () => Promise<
        AsyncGenerator<FileSystemFileHandle, void, undefined>
      >
    }
  >
}
