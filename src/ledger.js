/* Store separate detection and review records. Rerunning a model never overwrites a review. */
(() => {
  "use strict";
  const prefix = "jol.auto-reaction.v1.";
  const local = new Map();
  const hashes = new WeakMap();
  let persistent = true;
  function read(key) {
    if (persistent) {
      try { return localStorage.getItem(prefix + key); }
      catch { persistent = false; }
    }
    return local.get(key) ?? null;
  }
  function write(key,value) {
    if (value === null) local.delete(key); else local.set(key,value);
    if (persistent) {
      try {
        if (value === null) localStorage.removeItem(prefix + key);
        else localStorage.setItem(prefix + key,value);
      } catch { persistent = false; }
    }
  }
  function entries(owner) {
    const keys = new Set(local.keys());
    if (persistent) {
      try {
        for (let i=0;i<localStorage.length;i++) {
          const key=localStorage.key(i);
          if (key?.startsWith(prefix)) keys.add(key.slice(prefix.length));
        }
      } catch { persistent=false; }
    }
    const result=[];
    for (const key of keys) {
      if (!key.startsWith("event:")) continue;
      try {
        const record=JSON.parse(read(key));
        if (record?.owner!==owner || !Number.isFinite(record.at) || !Number.isFinite(record.start)) continue;
        const id=key.slice(6);
        result.push({...record,id,cancelled:read("cancel:"+id)==="1"});
      } catch { /* A corrupt record cannot affect other profiles. */ }
    }
    return result.sort((a,b)=>b.at-a.at);
  }
  async function fingerprint(file) {
    if (!crypto.subtle) return "session-"+crypto.getRandomValues(new Uint32Array(4)).join("-");
    // Hash every byte in bounded chunks, then hash the concatenated digests.
    const block=4*1024*1024;
    const parts=new Uint8Array(32*Math.ceil(file.size/block));
    for (let offset=0,index=0;offset<file.size;offset+=block,index+=32) {
      const bytes=await file.slice(offset,offset+block).arrayBuffer();
      parts.set(new Uint8Array(await crypto.subtle.digest("SHA-256",bytes)),index);
    }
    const digest=new Uint8Array(await crypto.subtle.digest("SHA-256",parts));
    return Array.from(digest,b=>b.toString(16).padStart(2,"0")).join("");
  }
  window.JolLedger = {
    fileId(file) {
      if (!hashes.has(file)) hashes.set(file,fingerprint(file));
      return hashes.get(file);
    },
    entries,
    register(id,record) { if (read("event:"+id)===null) write("event:"+id,JSON.stringify(record)); },
    cancelled(id) {return read("cancel:"+id)==="1";},
    setCancelled(id,flag) { if (read("event:"+id)!==null) write("cancel:"+id,flag ? "1" : null); },
    reset(owner) { for (const r of entries(owner)) {write("event:"+r.id,null);write("cancel:"+r.id,null);} },
    relevant(key) {return key===null || key.startsWith(prefix);},
    get persistent() {return persistent;}
  };
})();
