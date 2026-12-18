'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const C=require('../improvements-test/darkride/core'),Catalog=require('../improvements-test/darkride/catalog'),Session=require('../improvements-test/darkride/session');
function fixture(){
    let seq=0,failAt=Infinity;const entities={},deleted=[],edits=[],controls=[],timers=new Map();
    const NULL='NULL',a={sessionUUID:'ME',position:{x:0,y:1,z:0},orientation:C.IDENTITY,parentID:NULL,parentJointIndex:65535,
        collisionsEnabled:true,hmdLeanRecenterEnabled:false,disableDriveKey(){},enableDriveKey(){},
        goToLocation(p){this.position=p;}};
    const env={Uuid:{NULL},MyAvatar:a,Camera:{mode:'first person'},DriveKeys:{TRANSLATE_X:1,YAW:2},print(){},
        Quat:{lookAtSimple:()=>C.IDENTITY},Controller:{Hardware:{Keyboard:{W:'W',S:'S',A:'A',D:'D',Space:'Space'}},getValue:k=>k==='W'?1:0},
        Entities:{canRez:()=>true,addEntity(p){if(++seq===failAt){return NULL;}const id='E'+seq;entities[id]={id,...C.copy(p)};return id;},
            getEntityProperties:id=>entities[id]?C.copy(entities[id]):{id:NULL},
            editEntity(id,p){if(!entities[id]){return NULL;}edits.push([id,C.copy(p)]);const vehicle=p.vehicle?{...entities[id].vehicle,...p.vehicle}:entities[id].vehicle;
                Object.assign(entities[id],C.copy(p),{vehicle});return id;},
            deleteEntity(id){deleted.push(id);delete entities[id];},
            findRayIntersection:()=>({intersects:true,distance:3,intersection:{x:0,y:0,z:0}}),
            setVehicleControls(id,p){controls.push([id,p]);return !!entities[id];},clearVehicleControls(id){controls.push([id,null]);}},
        Script:{setTimeout(fn){const id=++seq;timers.set(id,fn);return id;},clearTimeout(id){timers.delete(id);}}};
    const catalog={vehicles:[Catalog.vehicle('Offline',1.8,0.8,4)],tracks:[Catalog.practice()]};
    const s=new Session(env,catalog,{assets:{}},'file:///test/',()=>{});
    return {s,env,entities,deleted,edits,controls,timers,setFail(n){failAt=n;},
        drain(){while(timers.size){const [id,fn]=timers.entries().next().value;timers.delete(id);fn();}}};
}
test('start support, short Space press, rocket fallback and cleanup',()=>{
    const {s,env,entities,drain}=fixture();
    s.build(0);drain();s.spawn(0);
    const support=Object.values(entities).find(e=>e.name==='TCARS / Start support');
    assert.equal(support.collisionless,false);
    assert.equal(support.dynamic,false);
    assert(Math.abs(support.position.y+support.dimensions.y/2+0.02)<1e-6);
    s.enter();entities[s.car.id].velocity=C.ZERO;
    s.keys.fire=true;s.update(0.02);
    const shot=Object.values(entities).find(e=>e.name==='TCARS / Projectile');
    assert.equal(shot.visible,true);
    assert(shot.density*shot.dimensions.x*shot.dimensions.y*shot.dimensions.z<15);
    assert(shot.position.y>entities[s.car.id].position.y);
    assert.deepEqual(shot.angularVelocity,C.ZERO);
    assert(entities[s.projectileModels[shot.id]].modelURL.endsWith('/assets/rockett.fbx'));
    env.Entities.isLoaded=()=>true;s.update(0.02);
    assert.equal(shot.visible,false);
    s.update(0.6);assert.equal(Object.keys(s.projectileModels).length,1);
    s.cleanup();assert.deepEqual(entities,{});
});
test('console loads all four real courses with static road geometry',()=>{
    const fs=require('node:fs'),vm=require('node:vm'),path=require('node:path');
    const root=path.join(__dirname,'../improvements-test');
    const tracks=['school-new','street','toy','space'].map(file=>({file:file+'.json'}));
    const signal={connect(){}};
    const context={print(){},Entities:{mousePressOnEntity:signal},MyAvatar:{},Camera:{},
        Controller:{keyPressEvent:signal},Quat:{},Uuid:{},SoundCache:{},Audio:{},Window:{},
        Script:{update:signal,setTimeout(){},clearTimeout(){},require(url){
            if(url.includes('catalog.js'))return {make:()=>({tracks})};
            if(url.includes('session.js'))return class {checkAPI(){}};
            return {};
        }},
        XMLHttpRequest:class {
            open(method,url){this.file=path.join(root,url.split('/improvements-test/')[1]);}
            send(){this.responseText=fs.readFileSync(this.file,'utf8');this.status=200;this.readyState=4;this.onreadystatechange();}
        }};
    const consoleScript=fs.readFileSync(path.join(__dirname,'../console-buttons-test/console-game-return-cleanup-v4.js'),'utf8');
    const instance={};vm.runInNewContext(consoleScript,context).call(instance);instance.preload('console');
    const room=tracks[0].data.entities;
    const tops=room.filter(e=>e.name==='Classroom desktop');
    assert.equal(tops.length,6);
    const imported=C.importEntities(tracks[0].data,{position:C.ZERO,origin:C.ZERO,rotation:C.IDENTITY},url=>url);
    const decks=imported.filter(e=>e.name==='Classroom desktop');
    assert.equal(decks.length,6);
    decks.forEach(e=>{
        assert.equal(e.type,'Box');assert(!e.dynamic && !e.visible && !e.collisionless);
        assert(Math.abs(e.position.y+e.dimensions.y/2+17.658)<0.01);
    });
    assert(room.filter(e=>/\/ruler\.fbx$/i.test(e.modelURL)).every(e=>e.shapeType==='box'));
    tracks.forEach(track=>{
        const road=track.data.entities.find(e=>/\/(justclassroom|streetrtrack|toytrackoct|spacetrack)\.fbx$/i.test(e.modelURL));
        assert.equal(road.shapeType,'static-mesh');assert(!road.compoundShapeURL);
    });
});
