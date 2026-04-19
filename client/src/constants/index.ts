export const LineRegx = /\r?\n/

export const WhiteRegx = /\s+/

export const VoidFunction = () => undefined

export const AcceptFileType = '.node,.tetra,.bcmap,.bc'

export const AcceptFileTypeSet = new Set(AcceptFileType.split(','))
