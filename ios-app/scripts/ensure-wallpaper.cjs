// 壁纸视频以 .b64 文本存仓库（快照推送不支持二进制），构建前还原为 mp4。
const fs = require('fs')
const path = require('path')
const mp4 = path.join(__dirname, '..', 'src', 'assets', 'default-wallpaper-mobile.mp4')
const b64 = mp4 + '.b64'
if (!fs.existsSync(mp4) && fs.existsSync(b64)) {
  fs.writeFileSync(mp4, Buffer.from(fs.readFileSync(b64, 'utf8').replace(/\s/g, ''), 'base64'))
  console.log('restored default-wallpaper-mobile.mp4 from .b64')
}
