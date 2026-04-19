import { clsx, type ClassValue } from 'clsx'
import { twMerge } from 'tailwind-merge'

export function cn(...inputs: ClassValue[]) {
  return twMerge(clsx(inputs))
}

interface BuildUrlParams {
  url: string
  params: Record<string, any>
}
export function buildUrl({ url, params }: BuildUrlParams) {
  let queryString = ''
  for (const key in params) {
    const value = params[key]
    if (value == null) {
      continue
    }
    queryString += `&${key}=${value}`
  }
  queryString = '?' + queryString.slice(1)
  return url + queryString
}

export function isNumber(x: unknown): x is number {
  return typeof x === 'number'
}

export function applyRotationMatrix(x: number, y: number, z: number, phi: number, theta: number, psi: number) {
  const phiRad = (phi * Math.PI) / 180
  const thetaRad = (theta * Math.PI) / 180
  const psiRad = (psi * Math.PI) / 180
  
  const cosPhi = Math.cos(phiRad)
  const sinPhi = Math.sin(phiRad)
  const cosTheta = Math.cos(thetaRad)
  const sinTheta = Math.sin(thetaRad)
  const cosPsi = Math.cos(psiRad)
  const sinPsi = Math.sin(psiRad)
  
  const a11 = cosPsi * cosPhi + cosTheta * sinPhi * sinPsi
  const a12 = -cosPsi * sinPhi - cosTheta * cosPhi * sinPsi
  const a13 = -sinPsi * sinTheta
  const a21 = sinPsi * cosPhi + cosTheta * sinPhi * cosPsi
  const a22 = -sinPsi * sinPhi + cosTheta * cosPhi * cosPsi
  const a23 = -cosPsi * sinTheta
  const a31 = sinTheta * sinPhi
  const a32 = sinTheta * cosPhi
  const a33 = cosTheta
  
  const rotatedX = a11 * x + a12 * y + a13 * z
  const rotatedY = a21 * x + a22 * y + a23 * z
  const rotatedZ = a31 * x + a32 * y + a33 * z
  
  return { x: rotatedX, y: rotatedY, z: rotatedZ }
}

export function eulerToThreeRotation(phi: number, theta: number, psi: number) {
  const phiRad = (phi * Math.PI) / 180
  const thetaRad = (theta * Math.PI) / 180
  const psiRad = (psi * Math.PI) / 180
  
  return {
    x: psiRad,
    y: thetaRad,
    z: phiRad,
  }
}
