export const ROLE_PERMISSIONS=Object.freeze({
 OWNER:Object.freeze(["view","execute","admin","owner"]),
 ADMIN:Object.freeze(["view","execute","admin"]),
 OPERATOR:Object.freeze(["view","execute"]),
 VIEWER:Object.freeze(["view"]),
});
export const ROUTE_PERMISSIONS=Object.freeze({
 dashboard:["workspace.read"],runs:["workspace.read"],run:["workspace.read"],test:["workspace.read"],
 artifacts:["workspace.read"],readiness:["workspace.read"],regressions:["workspace.read"],
 performance:["workspace.read"],telemetry:["workspace.read"],"lab-health":["workspace.read"],
 baselines:["baselines.manage"],operations:["runs.execute","firmware.manage"],
 workspace:["workspace.read"],devices:["devices.read"],topologies:["topology.read"],"network-intent":["network_intent.read"],
 credentials:["credentials.read"],configuration:["configurations.read"],pipelines:["pipelines.read"],infrastructure:["infrastructure.read"],
 administration:["users.read","roles.read","permissions.read","audit.read"],
 changes:["changes.read"],change:["changes.read"],
 drift:["devices.read","workspace.read"],"drift-detail":["devices.read","workspace.read"],
 knowledge:["knowledge.read","workspace.read"],"knowledge-doc":["knowledge.read","workspace.read"],
 audit:["audit.read"],
 "getting-started":[],docs:[],
});
const LEGACY_PERMISSION_ALIAS=Object.freeze({
 "workspace.read":"view","projects.read":"view","labs.read":"view","runs.read":"view",
 "evidence.read":"view","quality.read":"view","runs.execute":"execute",
 "firmware.manage":"execute","baselines.manage":"admin","workspace.manage":"admin",
 "users.read":"admin","users.manage":"admin","roles.read":"admin","roles.manage":"admin",
 "permissions.read":"admin","permissions.manage":"admin","audit.read":"admin","system.manage":"owner",
 "organizations.manage":"admin","projects.manage":"admin","labs.manage":"admin",
 "members.manage":"admin",
 "credentials.read":"view","credentials.manage":"admin","credentials.verify":"execute",
 "configurations.read":"view","configurations.manage":"admin","configurations.publish":"admin","configurations.deploy":"admin",
 "performance.read":"view","performance.manage":"admin","performance.publish":"admin",
 "devices.read":"view","devices.manage":"admin","devices.operate":"admin",
 "topology.read":"view","topology.manage":"admin","topology.publish":"admin",
 "topology.provider.manage":"admin","topology.provider.operate":"admin","topology.apply":"admin",
 "network_intent.read":"view","network_intent.manage":"admin","network_intent.publish":"admin",
 "network_automation.read":"view","network_automation.manage":"admin",
 "network_automation.approve":"admin","network_automation.execute":"admin",
 "pipelines.read":"view","pipelines.manage":"admin","pipelines.execute":"execute",
 "infrastructure.read":"view","infrastructure.manage":"admin","infrastructure.approve":"admin","infrastructure.execute":"admin","infrastructure.destroy":"admin","infrastructure.reconcile":"admin",
 "changes.read":"view","changes.manage":"execute","changes.approve":"admin",
 "drift.manage":"execute",
 "audit.export":"admin",
 "integrations.read":"view","integrations.manage":"admin",
 "knowledge.read":"view","knowledge.manage":"execute","knowledge.publish":"admin",
});
export function canPerform(subject,permission,projectId=null){
 if(subject&&typeof subject==="object"&&Array.isArray(subject.permissions)){
  if(!subject.permissions.includes(permission))return false;
  if(projectId&&subject.project_permissions&&typeof subject.project_permissions==="object"&&!Array.isArray(subject.project_permissions)&&subject.workspace_scope!=="WILDCARD"&&!((subject.projects||[]).includes("*"))){
   const scoped=subject.project_permissions[projectId];
   if(!Array.isArray(scoped))return false;
   return scoped.includes(permission);
  }
  return true;
 }
 const rawRole=subject&&typeof subject==="object"?subject.role:subject;
 const role=String(rawRole||"").toUpperCase();
 const legacyPermission=LEGACY_PERMISSION_ALIAS[permission]||permission;
 return (ROLE_PERMISSIONS[role]||[]).includes(legacyPermission);
}
export const canView=subject=>canPerform(subject,"workspace.read");
export const canExecute=subject=>canPerform(subject,"runs.execute");
export const canAdmin=subject=>canPerform(subject,"workspace.manage");
export const canOwner=subject=>canPerform(subject,"system.manage");
export const canAccessRoute=(subject,routeName)=>{
 const required=ROUTE_PERMISSIONS[routeName];
 if(!required)return false;
 if(required.length===0)return true;
 return required.some(permission=>canPerform(subject,permission));
};
