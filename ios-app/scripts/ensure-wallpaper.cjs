// 二进制资源以 .b64 文本存仓库（快照推送不支持二进制），构建前还原。
const fs = require('fs')
const path = require('path')
for (const name of ['default-wallpaper-mobile.mp4', 'bunny-icon.png']) {
  const file = path.join(__dirname, '..', 'src', 'assets', name)
  const b64 = file + '.b64'
  if (!fs.existsSync(file) && fs.existsSync(b64)) {
    fs.writeFileSync(file, Buffer.from(fs.readFileSync(b64, 'utf8').replace(/\s/g, ''), 'base64'))
    console.log('restored ' + name + ' from .b64')
  }
}
