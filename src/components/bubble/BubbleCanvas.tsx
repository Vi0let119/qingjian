// 气泡画布：可拖动 / 滚轮平移 / 点击涟漪 / 逐层展开。
// 设计意图见 docs/bubble-view.md：
// 气泡是"浏览与定位层"，点开笔记后才展开成书写纸面——书写不用气泡，避免光标与输入法错位。
import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
  type ReactNode,
} from "react";
import { RippleLayer, type RippleSpec } from "./RippleLayer";
import { WaveLayer } from "./WaveLayer";
import { useAppSettings } from "../../stores/useAppSettings";

// 布局与显示共用真实直径，避免文字经二次缩放变糊。
export const BUBBLE_VISUAL_SCALE = 1;

/** 视口缩放范围（滚轮）。下限保证气泡仍可读，上限避免糊成大块 */
export const ZOOM_MIN = 0.6;
export const ZOOM_MAX = 2;

/** 从 CSS 变量读主题光晕色（形如 "49,125,89"），供 Canvas 涟漪着色 */
function glowRgbFromCss(el: HTMLElement): string {
  const raw = getComputedStyle(el).getPropertyValue("--qj-glow-rgb").trim();
  return /^\d+,\d+,\d+$/.test(raw) ? raw : "74,124,89";
}

export interface BubbleItem {
  id: string;
  title: string;
  /** 气泡直径（px），由内容量决定 */
  size: number;
  /** 副标题：时间 / 数量 */
  meta?: string;
  /** 较浅的玻璃表示空笔记本。 */
  ghost?: boolean;
  /** 序号：用于 stagger 入场延迟 */
  index: number;
}

interface BubbleCanvasProps {
  items: BubbleItem[];
  onOpen: (item: BubbleItem, origin?: BubbleOrigin) => void;
  onManage?: (item: BubbleItem) => void;
  emptyHint?: ReactNode;
  /** 层级 key：变化时重播入场动画 */
  layerKey: string;
}

export type BubbleOrigin = { x: number; y: number; radius: number; cover: number };

function breathe(button: HTMLButtonElement, speed: number) {
  // 保持当前形变相位，直接改 CSS 时长会使轮廓突然跳转。
  const animation=button.querySelector(".qj-orb")?.getAnimations()
    .find(a=>a instanceof CSSAnimation && a.animationName==="qj-bubble-breathe");
  animation?.updatePlaybackRate(speed);
}
type Viewport = { w: number; h: number };
type Camera = {x:number; y:number; z:number};

export function pageCapacity({w,h}: Viewport) {
  return Math.max(1,Math.floor((w-60)/144)) * Math.max(1,Math.floor((h-132)/144));
}

export function layoutBubbles(items: BubbleItem[], {w,h}: Viewport) {
  const count = items.length;
  if (!count) return [];
  const cx=w/2, cy=h/2;
  const width=Math.max(1,w-60), height=Math.max(1,h-132);
  if (count<=7) {
    const center = count>=4;
    const n = center ? count-1 : count;
    const rx = Math.min(width*.32, height*.56, count===2 ? 166 : 290);
    const ry = Math.min(height*.345, rx*.8);
    const start = count===2 ? .12 : -Math.PI/2;
    const points=items.map((item,i)=>{
      const angle=start+2*Math.PI*(center ? i-1 : i)/n;
      const central=count===1 || (center && i===0);
      return {...item, x:cx+(central?0:Math.cos(angle)*rx), y:cy+(central?0:Math.sin(angle)*ry),
        size:Math.min(230, item.size*1.32 + (central?34:10))};
    });
    // 同时约束边界与每一对圆心距，给漂浮、键盘焦点环留出空间。
    let scale=1;
    for (const a of points) {
      scale=Math.min(scale,(width-2*Math.abs(cx-a.x))/a.size,(height-2*Math.abs(cy-a.y))/a.size);
      for(const b of points) if(a!==b)
        scale=Math.min(scale,2*(Math.hypot(a.x-b.x,a.y-b.y)-20)/(a.size+b.size));
    }
    // 小窗内只缩大气泡，最小直径仍需足够显示两行标题。
    const minSize=Math.min(92, Math.floor(ry-20), Math.floor(height-2*ry), Math.floor(width-2*rx));
    return points.map(a=>({...a,size:Math.max(1,minSize,Math.floor(a.size*scale))}));
  }
  // 笔记多时分行错落排列。每页容量由窗口大小决定，尾行单独居中。
  const minCols=Math.ceil(count/Math.max(1,Math.floor(height/144)));
  const cols=Math.min(Math.max(1,Math.floor(width/144)),Math.max(minCols,Math.round(Math.sqrt(count*width/height))));
  const rows=Math.ceil(count/cols);
  const stepX=Math.min(224,width/(cols+.22)), stepY=Math.min(200,height/rows);
  const diameter=Math.min(stepX,stepY)-22;
  return items.map((item,i)=>{
    const row=Math.floor(i/cols);
    const length=Math.min(cols,count-row*cols);
    return {...item, x:cx+stepX*(i%cols-(length-1)/2+(row%2 ? .1 : -.1)),
      y:cy+stepY*(row-(rows-1)/2), size:Math.max(1,Math.floor(Math.min(diameter,item.size*1.38+10)))};
  });
}

export function zoomAt(c: Camera,x:number,y:number,delta:number):Camera {
  const z=Math.min(ZOOM_MAX,Math.max(ZOOM_MIN,c.z*Math.exp(-delta*.0016)));
  return {x:x-(x-c.x)*z/c.z,y:y-(y-c.y)*z/c.z,z};
}

const lastPage=new Map<string,number>();
function readPage(key:string) { return lastPage.get(key) ?? 0; }

const home = {x:0,y:0,z:1};

export function BubbleCanvas({items,onOpen,onManage,emptyHint,layerKey}:BubbleCanvasProps) {
  const wrap=useRef<HTMLDivElement>(null);
  const stage=useRef<HTMLDivElement>(null);
  const wave=useAppSettings(s=>s.wave);
  const [viewport,setViewport]=useState({w:900,h:560});
  const [ripple,setRipple]=useState<RippleSpec|null>(null);
  const clearRipple=useCallback(()=>setRipple(null),[]);
  // 返回浏览时保留所在页，避免从第 2 页打开笔记后总跳回首页。
  const [page,setPage]=useState(()=>readPage(layerKey));
  const capacity=pageCapacity(viewport);
  const pages=Math.max(1,Math.ceil(items.length/capacity));
  const current=Math.min(page,pages-1);
  const placed=useMemo(()=>layoutBubbles(items.slice(current*capacity,(current+1)*capacity),viewport),
    [items,current,capacity,viewport]);
  const camera=useRef(home);
  const target=useRef(home);
  const frame=useRef(0);
  const drag=useRef<{x:number;y:number;id:number;startX:number;startY:number;moved:boolean}|null>(null);

  const splash=(x:number,y:number)=>{
    setRipple({x,y,at:performance.now(),rgb:glowRgbFromCss(wrap.current!),
      dark:document.documentElement.dataset.base==="dark"});
  };

  // 高频手势仅更新舞台的合成变换。所有滚轮事件合并到下一次绘制。
  const move=useCallback((to:Camera, immediate=false)=>{
    target.current=to;
    if (immediate) camera.current=to;
    if(frame.current) return;
    let last=performance.now();
    const draw=(t:number)=>{
      const a=camera.current,b=target.current;
      const k=1-Math.exp(-Math.max(8,t-last)/55);
      last=t;
      const done=Math.abs(a.x-b.x)+Math.abs(a.y-b.y)+Math.abs(a.z-b.z)*1000<.2;
      const c=done?b:{x:a.x+(b.x-a.x)*k,y:a.y+(b.y-a.y)*k,z:a.z+(b.z-a.z)*k};
      camera.current=c;
      if(stage.current) stage.current.style.transform=`translate3d(${c.x}px,${c.y}px,0) scale(${c.z})`;
      frame.current=done?0:requestAnimationFrame(draw);
    };
    frame.current=requestAnimationFrame(draw);
  },[]);

  useLayoutEffect(()=>{
    const el=wrap.current!;
    const resize=()=>setViewport({w:el.clientWidth,h:el.clientHeight});
    const ro=new ResizeObserver(resize);
    ro.observe(el);
    resize();
    const wheel=(e:WheelEvent)=>{
      e.preventDefault();
      if(drag.current) return;
      const r=el.getBoundingClientRect();
      const unit=e.deltaMode===1?16:e.deltaMode===2?r.height:1;
      move(zoomAt(target.current,e.clientX-r.left,e.clientY-r.top,e.deltaY*unit),
        matchMedia("(prefers-reduced-motion: reduce)").matches);
    };
    el.addEventListener("wheel",wheel,{passive:false});
    return ()=>{
      ro.disconnect();
      el.removeEventListener("wheel",wheel);
      cancelAnimationFrame(frame.current);
      frame.current=0;
    };
  },[move]);
  useLayoutEffect(()=>{setPage(readPage(layerKey));},[layerKey]);
  const turnPage=(next:number)=>{
    lastPage.set(layerKey,next);
    setPage(next);
  };
  useLayoutEffect(()=>{
    drag.current=null;
    move(home,true);
    if(stage.current) stage.current.style.transform="none";
  },[layerKey,current,move]);
  useEffect(()=>{
    if (items.length && page>=pages && page===readPage(layerKey)) {
      lastPage.delete(layerKey);
      setPage(0);
    }
  },[page,pages,items.length,layerKey]);

  return <div ref={wrap} className="qj-bubble-canvas" role="group" aria-label="气泡视图"
    onPointerDown={e=>{
      if(e.button!==0 || !e.isPrimary || (e.target as Element).closest("button,nav")) return;
      const c=camera.current;
      move(c,true);
      drag.current={x:e.clientX-c.x,y:e.clientY-c.y,id:e.pointerId,
        startX:e.clientX,startY:e.clientY,moved:false};
      e.currentTarget.setPointerCapture(e.pointerId);
    }}
    onPointerMove={e=>{
      const d=drag.current;
      if(d?.id!==e.pointerId) return;
      if(Math.hypot(e.clientX-d.startX,e.clientY-d.startY)>3) d.moved=true;
      if(d.moved) move({x:e.clientX-d.x,y:e.clientY-d.y,z:camera.current.z},true);
    }}
    onPointerUp={e=>{
      const d=drag.current;
      if(d?.id!==e.pointerId) return;
      drag.current=null;
      if(!d.moved && !matchMedia("(prefers-reduced-motion: reduce)").matches) {
        const r=e.currentTarget.getBoundingClientRect();
        splash(e.clientX-r.left,e.clientY-r.top);
      }
    }}
    onLostPointerCapture={e=>{if(drag.current?.id===e.pointerId) drag.current=null;}}
    onDoubleClick={e=>{if(!(e.target as Element).closest("button,nav")) move(home,true);}}>
    <WaveLayer settings={wave} ripple={ripple}/>
    {!placed.length && <div className="qj-bubble-empty">{emptyHint}</div>}
    <div className={"qj-bubble-stage"+(placed.length>12?" is-dense":"")} ref={stage} key={layerKey+":"+current}>
      {placed.map((b,i)=><button key={b.id} type="button" data-bubble
        className={"qj-bubble"+(b.ghost?" is-ghost":"")} title={b.title}
        style={{left:Math.round(b.x-b.size/2),top:Math.round(b.y-b.size/2),width:b.size,height:b.size,
          "--lag":Math.min(i*38,215)+"ms","--phase":-i*1.81+"s","--period":(8+i%4*.85)+"s",
          "--title-size":Math.min(19,b.size*.132)+"px"} as CSSProperties}
        onPointerEnter={e=>breathe(e.currentTarget,2)}
        onPointerLeave={e=>breathe(e.currentTarget,1)}
        onPointerMove={e=>{
          if(e.pointerType==="touch" || matchMedia("(prefers-reduced-motion: reduce)").matches) return;
          const btn=e.currentTarget, r=btn.getBoundingClientRect();
          const x=(e.clientX-r.left)/r.width-.5, y=(e.clientY-r.top)/r.height-.5;
          btn.style.setProperty("--pull-x",x*10+"px");
          btn.style.setProperty("--pull-y",y*8+"px");
          btn.style.setProperty("--light-x",50+x*80+"%");
          btn.style.setProperty("--light-y",45+y*75+"%");
        }}
        onContextMenu={e=>{if(onManage){e.preventDefault();onManage(b);}}}
        onKeyDown={e=>{if(e.key==="F2" && onManage){e.preventDefault();onManage(b);}}}
        onClick={e=>{
          if(e.detail>1) return;
          if(matchMedia("(prefers-reduced-motion: reduce)").matches) return onOpen(b);
          const r=wrap.current!.getBoundingClientRect();
          const glass=e.currentTarget.querySelector(".qj-orb")!.getBoundingClientRect();
          const x=glass.left+glass.width/2-r.left, y=glass.top+glass.height/2-r.top;
          const cover=Math.hypot(Math.max(x,r.width-x),Math.max(y,r.height-y));
          const origin={x,y,radius:glass.width/2,cover};
          // 鼠标用触点，键盘激活时从气泡中心起波。展开圆心始终跟随当前玻璃的位置。
          splash(e.detail ? e.clientX-r.left : origin.x, e.detail ? e.clientY-r.top : origin.y);
          onOpen(b,origin);
        }}>
        <span className="qj-orb">
          <span className="qj-bubble-title">{b.title}</span>
          {b.meta && <span className="qj-orb-meta">{b.meta}</span>}
        </span>
      </button>)}
    </div>
    {pages>1 && <nav className="qj-orb-pages" aria-label="气泡分页">
      <button disabled={!current} onClick={()=>turnPage(current-1)} aria-label="上一页">‹</button>
      <span>{current+1} / {pages}</span>
      <button disabled={current===pages-1} onClick={()=>turnPage(current+1)} aria-label="下一页">›</button>
    </nav>}
    <RippleLayer ripple={ripple} onDone={clearRipple}/>
  </div>;
}
