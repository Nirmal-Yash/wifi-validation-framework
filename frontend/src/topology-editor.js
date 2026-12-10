const clone=value=>JSON.parse(JSON.stringify(value??{nodes:[],links:[]}));
const clamp=(value,min,max)=>Math.max(min,Math.min(max,value));

export function moveTopologyNodes(definition,nodeIds,deltaX,deltaY){
 const selected=new Set(nodeIds||[]);
 return {
  ...definition,
  nodes:(definition?.nodes||[]).map(node=>selected.has(node.id)?{
   ...node,
   x:clamp(Math.round((Number(node.x)||0)+(Number(deltaX)||0)),0,10000),
   y:clamp(Math.round((Number(node.y)||0)+(Number(deltaY)||0)),0,10000),
  }:node),
 };
}

export function removeTopologySelection(definition,nodeIds=[],linkId=""){
 const removed=new Set(nodeIds);
 return {
  nodes:(definition?.nodes||[]).filter(node=>!removed.has(node.id)),
  links:(definition?.links||[]).filter(link=>
   link.id!==linkId&&!removed.has(link.source_node_id)&&!removed.has(link.target_node_id)
  ),
 };
}

export function copyTopologySelection(definition,nodeIds=[],linkId=""){
 const ids=new Set(nodeIds);
 const selectedLink=(definition?.links||[]).find(link=>link.id===linkId);
 if(selectedLink){
  ids.add(selectedLink.source_node_id);
  ids.add(selectedLink.target_node_id);
 }
 const nodes=(definition?.nodes||[]).filter(node=>ids.has(node.id)).map(clone);
 const links=(definition?.links||[]).filter(link=>
  ids.has(link.source_node_id)&&ids.has(link.target_node_id)&&
  (!selectedLink||link.id===selectedLink.id||nodeIds.length>0)
 ).map(clone);
 return {nodes,links};
}

export function pasteTopologySelection(definition,clipboard,{offset=40,idFactory}={}){
 if(typeof idFactory!=="function")throw new TypeError("idFactory is required");
 const copied=clone(clipboard||{nodes:[],links:[]});
 if(!copied.nodes.length)return {definition:clone(definition),nodeIds:[]};
 if((definition?.nodes||[]).length+copied.nodes.length>128)throw new Error("The topology node limit is 128.");
 if((definition?.links||[]).length+copied.links.length>512)throw new Error("The topology link limit is 512.");
 const idMap=new Map(copied.nodes.map(node=>[node.id,idFactory("node")]));
 const nodes=copied.nodes.map(node=>({
  ...node,
  id:idMap.get(node.id),
  name:String(node.name||"Node")+" copy",
  x:clamp(Math.round((Number(node.x)||0)+offset),0,10000),
  y:clamp(Math.round((Number(node.y)||0)+offset),0,10000),
  properties:{...(node.properties||{})},
 }));
 const links=copied.links.map(link=>({
  ...link,
  id:idFactory("link"),
  source_node_id:idMap.get(link.source_node_id),
  target_node_id:idMap.get(link.target_node_id),
 }));
 return {
  definition:{nodes:[...(definition?.nodes||[]),...nodes],links:[...(definition?.links||[]),...links]},
  nodeIds:nodes.map(node=>node.id),
 };
}

export function createTopologyHistory(initial,maxEntries=60){
 let current=clone(initial),past=[],future=[];
 const equal=(left,right)=>JSON.stringify(left)===JSON.stringify(right);
 return {
  get canUndo(){return past.length>0;},
  get canRedo(){return future.length>0;},
  get current(){return clone(current);},
  commit(next,previous=current){
   const candidate=clone(next);
   if(equal(previous,candidate))return clone(current);
   past.push(clone(previous));
   if(past.length>maxEntries)past.shift();
   future=[];
   current=candidate;
   return clone(current);
  },
  undo(){
   if(!past.length)return null;
   future.push(clone(current));
   current=past.pop();
   return clone(current);
  },
  redo(){
   if(!future.length)return null;
   past.push(clone(current));
   current=future.pop();
   return clone(current);
  },
  reset(next){
   current=clone(next);past=[];future=[];
   return clone(current);
  },
  replace(next){
   current=clone(next);
   return clone(current);
  },
 };
}


function semanticTierForNode(node) {
 const raw = `${node?.node_type || ""} ${node?.role || ""} ${node?.name || ""}`.toLowerCase();
 if (/(router|gateway|wan|cloud|core|isp|frr)/.test(raw)) return 0;
 if (/(firewall|ids|ips|vpn|sec|palo|forti)/.test(raw)) return 1;
 if (/(switch|bridge|l2|l3|dist|agg)/.test(raw)) return 2;
 if (/(^ap$|access_point|hostapd|wireless|wifi_ap|_ap\b)/.test(raw)) return 3;
 return 4;
}

export function autoLayoutTopology(definition, options = {}) {
 const nodes = (definition?.nodes || []).map(clone).sort((a, b) => String(a.id).localeCompare(String(b.id)));
 const links = (definition?.links || []).map(clone);
 if (nodes.length < 2) return clone(definition || { nodes: [], links: [] });

 const mode = String(options.mode || "hierarchical").toLowerCase();
 const adjacency = new Map(nodes.map((node) => [node.id, new Set()]));
 for (const link of links) {
  if (adjacency.has(link.source_node_id) && adjacency.has(link.target_node_id)) {
   adjacency.get(link.source_node_id).add(link.target_node_id);
   adjacency.get(link.target_node_id).add(link.source_node_id);
  }
 }

 const nodeById = new Map(nodes.map((n) => [n.id, n]));
 const positions = new Map();
 const hGap = Math.max(180, Number(options.columnGap) || 210);
 const vGap = Math.max(120, Number(options.rowGap) || 150);

 if (mode === "force") {
  // Deterministic force-directed layout with minimum separation
  const count = nodes.length;
  const radius = Math.max(180, count * 36);
  const state = nodes.map((n, idx) => {
   const angle = (2 * Math.PI * idx) / count;
   return {
    id: n.id,
    x: 600 + Math.cos(angle) * radius,
    y: 420 + Math.sin(angle) * radius,
    vx: 0,
    vy: 0,
   };
  });
  const idxById = new Map(state.map((s, i) => [s.id, i]));
  for (let iter = 0; iter < 90; iter += 1) {
   for (let i = 0; i < state.length; i += 1) {
    for (let j = i + 1; j < state.length; j += 1) {
     const dx = state[j].x - state[i].x;
     const dy = state[j].y - state[i].y;
     const dist = Math.max(1, Math.hypot(dx, dy));
     const minSep = 165;
     const repulse = dist < minSep ? (minSep - dist) * 0.45 : (9500 / (dist * dist));
     const fx = (dx / dist) * repulse;
     const fy = (dy / dist) * repulse;
     state[i].vx -= fx;
     state[i].vy -= fy;
     state[j].vx += fx;
     state[j].vy += fy;
    }
   }
   for (const link of links) {
    const aIdx = idxById.get(link.source_node_id);
    const bIdx = idxById.get(link.target_node_id);
    if (aIdx === undefined || bIdx === undefined) continue;
    const dx = state[bIdx].x - state[aIdx].x;
    const dy = state[bIdx].y - state[aIdx].y;
    const dist = Math.max(1, Math.hypot(dx, dy));
    const attract = (dist - 210) * 0.06;
    const fx = (dx / dist) * attract;
    const fy = (dy / dist) * attract;
    state[aIdx].vx += fx;
    state[aIdx].vy += fy;
    state[bIdx].vx -= fx;
    state[bIdx].vy -= fy;
   }
   for (const s of state) {
    s.x = Math.min(9800, Math.max(100, s.x + s.vx * 0.5));
    s.y = Math.min(9800, Math.max(100, s.y + s.vy * 0.5));
    s.vx *= 0.45;
    s.vy *= 0.45;
   }
  }
  for (const s of state) {
   positions.set(s.id, { x: Math.round(s.x), y: Math.round(s.y) });
  }
 } else if (mode === "layered") {
  // BFS topological layers with barycenter crossing reduction
  const visited = new Set();
  const tierBuckets = new Map();
  let baseLevel = 0;
  for (const node of nodes) {
   if (visited.has(node.id)) continue;
   const queue = [node.id];
   const comp = [];
   visited.add(node.id);
   while (queue.length) {
    const cur = queue.shift();
    comp.push(cur);
    for (const nbr of [...(adjacency.get(cur) || [])].sort()) {
     if (!visited.has(nbr)) {
      visited.add(nbr);
      queue.push(nbr);
     }
    }
   }
   const root = [...comp].sort((a, b) => (adjacency.get(b)?.size || 0) - (adjacency.get(a)?.size || 0) || a.localeCompare(b))[0];
   const levels = new Map([[root, 0]]);
   const walk = [root];
   for (let i = 0; i < walk.length; i += 1) {
    const cur = walk[i];
    for (const nbr of [...(adjacency.get(cur) || [])].sort()) {
     if (!levels.has(nbr)) {
      levels.set(nbr, levels.get(cur) + 1);
      walk.push(nbr);
     }
    }
   }
   let maxLvl = 0;
   for (const id of comp) {
    const lvl = baseLevel + (levels.get(id) || 0);
    maxLvl = Math.max(maxLvl, lvl);
    if (!tierBuckets.has(lvl)) tierBuckets.set(lvl, []);
    tierBuckets.get(lvl).push(id);
   }
   baseLevel = maxLvl + 1;
  }
  const sortedLevels = [...tierBuckets.keys()].sort((a, b) => a - b);
  for (const lvl of sortedLevels) {
   const ids = tierBuckets.get(lvl).sort();
   const startX = Math.max(140, 560 - ((ids.length - 1) * hGap) / 2);
   ids.forEach((id, idx) => {
    positions.set(id, {
     x: Math.min(9800, Math.round(startX + idx * hGap)),
     y: Math.min(9800, 110 + lvl * vGap),
    });
   });
  }
 } else {
  // Default: Semantic Hierarchical Network Tiers (Core -> Firewall -> Switch -> AP -> Endpoints)
  const tierMap = new Map();
  for (const node of nodes) {
   const tier = semanticTierForNode(node);
   if (!tierMap.has(tier)) tierMap.set(tier, []);
   tierMap.get(tier).push(node.id);
  }
  const tiers = [...tierMap.keys()].sort((a, b) => a - b);
  const xById = new Map();
  tiers.forEach((tier, tierIdx) => {
   const ids = [...tierMap.get(tier)];
   // Barycenter sort against already placed neighbors to reduce edge crossings
   ids.sort((a, b) => {
    const nbrsA = [...(adjacency.get(a) || [])].filter((n) => xById.has(n));
    const nbrsB = [...(adjacency.get(b) || [])].filter((n) => xById.has(n));
    const avgA = nbrsA.length ? nbrsA.reduce((s, n) => s + xById.get(n), 0) / nbrsA.length : 0;
    const avgB = nbrsB.length ? nbrsB.reduce((s, n) => s + xById.get(n), 0) / nbrsB.length : 0;
    if (nbrsA.length && nbrsB.length && Math.abs(avgA - avgB) > 1) return avgA - avgB;
    return String(nodeById.get(a)?.name || a).localeCompare(String(nodeById.get(b)?.name || b));
   });
   const totalWidth = (ids.length - 1) * hGap;
   const startX = Math.max(140, 560 - totalWidth / 2);
   const yPos = Math.min(9800, 110 + tierIdx * vGap);
   ids.forEach((id, idx) => {
    const xPos = Math.min(9800, Math.round(startX + idx * hGap));
    xById.set(id, xPos);
    positions.set(id, { x: xPos, y: yPos });
   });
  });
 }

 return {
  ...clone(definition),
  nodes: nodes.map((node) => ({ ...node, ...(positions.get(node.id) || { x: node.x, y: node.y }) })),
  links,
 };
}
