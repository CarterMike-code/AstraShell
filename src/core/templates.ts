// Match named placeholders without capturing shell variables or awk blocks.
const placeholder = /(?<![$\\{])\{([\p{L}_][\p{L}\p{N}_ .-]{0,63})\}(?!\})/gu
export function fillTemplate(command:string,values:Record<string,string>) {
  return command.replace(placeholder,(all,name:string)=>Object.hasOwn(values,name)?values[name]:all)
}
export function templateParams(command:string) {
  return [...new Set([...command.matchAll(placeholder)].map(m=>m[1]))]
}
