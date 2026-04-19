import { Toaster as SonnerToaster, type ToasterProps } from 'sonner'

function Toaster(props: ToasterProps) {
  return (
    <SonnerToaster
      position="top-right"
      richColors
      toastOptions={{
        duration: 4000,
      }}
      {...props}
    />
  )
}

export { Toaster }

