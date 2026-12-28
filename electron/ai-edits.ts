import { AssistantEditStore, aiFilePath } from '../src/core/ai-edits'
import { isRemoteTrashPath } from '../src/core/file-removal'
import { redactForChat } from '../src/core/privacy'
import { paths } from '../src/core/shared'
import { type RemoteFiles, sftpCall, assertPath } from './files'
import { executeMoveToTrash, planMoveToTrash } from './remote-trash'

const stores = new WeakMap<RemoteFiles, AssistantEditStore>()

async function guardParent(fs:RemoteFiles,path:string) {
  assertPath(aiFilePath(path),true)
  if (isRemoteTrashPath(path)) throw new Error('禁止访问远程回收站隔离目录')
  const folder=paths.parent(path)
  if (await sftpCall<string>(done=>fs.sftp.realpath(folder,done))!==folder)
    throw new Error('目录含链接，AI 仅能访问真实路径')
}

async function current(fs:RemoteFiles,path:string) {
  await guardParent(fs,path)
  try { return await fs.read(path) }
  catch(e) {
    if ((e as {code?:number}).code===2) return undefined
    throw e
  }
}

export async function readAssistantFile(fs:RemoteFiles,path:string,token:string) {
  const file=await current(fs,path)
  if (!file) throw new Error('文件不存在')
  return redactForChat(file.text,token)
}

export function remoteEditStore(fs:RemoteFiles) {
  let store=stores.get(fs)
  if (!store) {
    store=new AssistantEditStore({
      read:path=>current(fs,path),
      change:async action=>{
        await guardParent(fs,action.path)
        await fs.change(action)
      },
      trashRemove:async path=>{
        await guardParent(fs,path)
        const plan = await planMoveToTrash(fs, path, { directory: false, recursive: false })
        await executeMoveToTrash(fs, path, plan)
      },
    })
    stores.set(fs,store)
  }
  return store
}
