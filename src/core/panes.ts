export type Axis = 'horizontal'|'vertical'
export type Pane = string | {axis:Axis; ratio:number; first:Pane; second:Pane}
export const pair = (axis:Axis,first:Pane,second:Pane):Pane => ({axis,first,second,ratio:.5})
export function leaves(tree:Pane):string[] {
  return typeof tree==='string' ? [tree] : [...leaves(tree.first),...leaves(tree.second)]
}
export function substitute(tree:Pane,id:string,withPane:Pane|null):Pane|null {
  if(typeof tree==='string') return tree===id?withPane:tree
  const first=substitute(tree.first,id,withPane), second=substitute(tree.second,id,withPane)
  if(first===null||second===null)return first??second
  return {...tree,first,second}
}
export function grid(ids:string[]):Pane {
  if(ids.length<2)return ids[0]
  const row=pair('horizontal',ids[0],ids[1])
  if(ids.length===2)return row
  return pair('vertical',row,ids.length===3?ids[2]:pair('horizontal',ids[2],ids[3]))
}
export type Box={x:number;y:number;w:number;h:number}
export function layout(tree:Pane|null) {
  const boxes=new Map<string,Box>()
  const handles:{node:Exclude<Pane,string>;box:Box;key:string}[]=[]
  function place(node:Pane,box:Box,key:string) {
    if(typeof node==='string'){ boxes.set(node,box);return }
    const {x,y,w,h}=box, r=node.ratio
    handles.push({node,box,key})
    if(node.axis==='horizontal'){
      place(node.first,{...box,w:w*r},key+'0')
      place(node.second,{...box,x:x+w*r,w:w*(1-r)},key+'1')
    }else{
      place(node.first,{...box,h:h*r},key+'0')
      place(node.second,{...box,y:y+h*r,h:h*(1-r)},key+'1')
    }
  }
  if(tree)place(tree,{x:0,y:0,w:100,h:100},'root')
  return {boxes,handles}
}
