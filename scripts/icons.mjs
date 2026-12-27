import sharp from 'sharp'
import { writeFile } from 'node:fs/promises'
import png2icons from 'png2icons'
import pngToIco from 'png-to-ico'
const png = await sharp('public/mark.svg', {density: 650}).resize(1024, 1024).png().toBuffer()
await sharp(png).resize(512).png().toFile('public/icon.png')
const icns = png2icons.createICNS(png, png2icons.BILINEAR, 0)
await writeFile('assets/app.icns',icns)
await writeFile('assets/app.ico',await pngToIco('public/icon.png'))
