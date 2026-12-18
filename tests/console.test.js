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
    const tracks=['school-new','street','toy','space'].map(file=>({id:file+'.json',file:file+'.json'}));
    let click, manifest, built;
    const signal={connect(){}};
    const context={print(){},Entities:{mousePressOnEntity:{connect(fn){click=fn;}}},MyAvatar:{},Camera:{},
        Controller:{keyPressEvent:signal},Quat:{},Uuid:{},SoundCache:{},Audio:{},Window:{},
        Script:{update:signal,setTimeout(){},clearTimeout(){},require(url){
            if(url.includes('catalog.js'))return {make:()=>({tracks})};
            if(url.includes('session.js'))return class {constructor(env,catalog,m){manifest=m;} checkAPI(){} removeTrack(){} build(index){built=index;}};
            return {};
        }},
        XMLHttpRequest:class {
            open(method,url){this.file=path.join(root,url.split('/improvements-test/')[1]);}
            send(){this.responseText=fs.readFileSync(this.file,'utf8');this.status=200;this.readyState=4;this.onreadystatechange();}
        }};
    const consoleScript=fs.readFileSync(path.join(__dirname,'../console-buttons-test/console-game-return-cleanup-v4.js'),'utf8');
    const instance={};vm.runInNewContext(consoleScript,context).call(instance);instance.preload('console');
    const deleted=[];
    const tag={owner:'test',version:1,kind:'track',session:'test/1797592707258/0.9960834731183987'};
    const entity=t=>({name:'TCARS / Desk',userData:JSON.stringify({tcars:t})});
    const objects={console:{position:{x:10263.355,y:10776.533,z:10015.088}},
        button:{parentID:'console',userData:'{"tcarsConsoleButton":"CLEANUP"}'},
        old:entity(tag),active:entity({...tag,session:'test/current'}),car:entity({...tag,kind:'car'})};
    Object.assign(context.Entities,{findEntities:()=>Object.keys(objects),
        getEntityProperties:id=>objects[id],deleteEntity:id=>deleted.push(id)});
    click('button');assert.deepEqual(deleted,['old']);
    const street=tracks[1].data.entities.find(e=>/streetrtrack/.test(e.modelURL));
    const mapping=street.compoundShapeURL.slice(4);
    const expected=path.basename(mapping,'.collision');
    objects.button.userData='{"tcarsConsoleButton":"TRACK_02"}';
    let stored='',uploads=0,now=Date.now();
    context.Date={now:()=>now+=500};
    context.Entities.canWriteAssets=()=>true;
    context.Assets={
        getMapping(key,cb){assert.equal(key,mapping);cb(stored?null:'missing',stored);},
        putAsset({data},cb){uploads++;cb(null,{hash:require('node:crypto').createHash('sha256').update(data).digest('hex')});},
        setMapping(key,hash,cb){assert.equal(key,mapping);stored=hash;cb(null);}
    };
    context.XMLHttpRequest=class {
        open(method,url){this.url=url;}
        send(){this.status=200;this.readyState=4;this.response=fs.readFileSync(path.join(root,this.url.split('/improvements-test/')[1]));this.onreadystatechange();}
    };
    click('button');assert.equal(stored,expected);assert.equal(built,1);
    built=null;click('button');assert.equal(uploads,1);assert.equal(built,1);
    stored='wrong';built=null;click('button');assert.equal(built,null);assert.equal(uploads,1);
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
        assert.equal(road.shapeType,'static-mesh');if(track.file!=='street.json'){assert(!road.compoundShapeURL);return;}
        const base='https://judasshuffle.github.io/tcars/improvements-test/';
        const session=new Session(fixture().env,{tracks},manifest,base,()=>{});
        const [model]=C.importEntities({entities:[road]},{position:C.ZERO,origin:C.ZERO,rotation:C.IDENTITY},url=>session.asset(url));
        assert.equal(model.compoundShapeURL,road.compoundShapeURL);
        assert(!model.dynamic && !model.collisionless);
        const data=fs.readFileSync(path.join(root,road.compoundShapeURL.slice('atp:/tcars/'.length)));
        const hash=require('node:crypto').createHash('sha256').update(data).digest('hex');
        assert.equal(road.compoundShapeURL,'atp:/tcars/assets/'+hash+'.collision');
        assert.equal(data.toString('ascii',0,4),'DRCM');
        assert.equal(data.readUInt32LE(4),1);
        const n=data.readUInt32LE(12),t=data.readUInt32LE(16);
        assert(t>0 && t<=200000 && n>=3 && n<=3*t);
        assert.equal(data.length,72+12*(n+t));
        const points=Array.from({length:n},(_,i)=>['x','y','z'].map((k,j)=>{
            const v=data.readFloatLE(72+i*12+j*4);
            assert(v>=0 && v<=1);
            return road.localPosition[k]+(v-0.5)*road.dimensions[k];
        }));
        // Probe the saved starting grid and the four Blues wheel positions.
        const probes=[[0,0],[-0.93,-1.85],[0.93,-1.85],[-0.93,1.85],[0.93,1.85]];
        const hits=probes.map(()=>[]);
        for(let i=0;i<t;i++){
            const ids=[0,1,2].map(j=>data.readUInt32LE(72+12*(n+i)+4*j));
            assert(ids.every(id=>id<n) && new Set(ids).size===3);
            const [a,b,c]=ids.map(id=>points[id]);
            const bx=b[0]-a[0],bz=b[2]-a[2],cx=c[0]-a[0],cz=c[2]-a[2];
            const det=bx*cz-bz*cx;
            if(det>=-1e-9)continue; // upward road faces only
            probes.forEach(([dx,dz],j)=>{
                const x=-66.80615+dx-a[0],z=-12.42627+dz-a[2];
                const u=(x*cz-z*cx)/det,v=(z*bx-x*bz)/det;
                if(u>=0 && v>=0 && u+v<=1)hits[j].push(a[1]+u*(b[1]-a[1])+v*(c[1]-a[1]));
            });
        }

        assert(hits.every(h=>h.some(y=>Math.abs(y+146.575)<0.05)));
    });
});

test('replacement track stays level and only active sessions renew short leases',()=>{
    const {s,env,entities,drain}=fixture();
    s.build(0);drain();const y=s.track.frame.position.y;
    env.Entities.findRayIntersection=()=>({intersects:true,distance:2,intersection:{y:y-1.24}});
    s.build(0);drain();assert.equal(s.track.frame.position.y,y);
    const piece=entities[s.track.ids[0]];
    assert.equal(piece.lifetime,180);piece.age=31;s.update(31);
    assert.equal(piece.lifetime,211);
});
