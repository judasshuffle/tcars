// TCARS physical-console gameplay PLAYTEST. Independent per visitor; no Interface script launcher.
// The console remains in-world. This entity script may unload when the player drives out of range.
(function () {
    'use strict';
    var ROOT = 'https://judasshuffle.github.io/tcars/improvements-test/';
    var streetCollision = 'assets/62d27bf50e3bc48a45400d6c4ab5f56c7ca229a9996497d523e11a8dccd9d68b.collision';
    var consoleID = null, session = null, catalog = null, ready = false, closed = false;
    var requests = [], lastHit = 0, failed = [], connected = false;
    var returnPose = null; // Capture the safe spot beside the console before entering a car.
    // F: leave car, remove owned vehicle, then return to console.
    var carIds = ['BLUES', 'CAPRI', 'TORINO', '2BEATLE', 'DS'];
    var trackIds = ['school-new.json', 'street.json', 'toy.json', 'space.json'];
    function log(s) { print('[TCARS console] ' + s); }
    function say(s) {
        log(s);
        try { if (typeof Chat !== 'undefined' && typeof Chat.showMessage === 'function') {
            Chat.showMessage('TCARS: ' + s);
        } } catch (e) { log('Chat unavailable: ' + e); }
    }
    function loadJSON(path, cb) {
        var x = new XMLHttpRequest(), done = false, timer;
        requests.push(x);
        function finish(err, data) { if (done) { return; } done = true;
            Script.clearTimeout(timer); cb(err, data); }
        x.onreadystatechange = function () {
            if (x.readyState !== 4 || closed) { return; }
            try {
                if (x.status !== 200 && x.status !== 0) { throw new Error('HTTP ' + x.status); }
                finish(null, JSON.parse(x.responseText));
            } catch (e) { finish(path + ': ' + e.message); }
        };
        timer = Script.setTimeout(function () { finish(path + ': timeout'); try { x.abort(); } catch (e) {} }, 15000);
        x.open('GET', ROOT + path, true);
        x.send();
    }
    // One-time recovery for the disconnected Classroom build verified in the
    // Dec 18 snapshot. Match its exact launch timestamp and nonce, never a
    // player name or proximity alone. No avatar identifier is published.
    function clearAbandonedClassroom() {
        var centre = Entities.getEntityProperties(consoleID, ['position']).position;
        if (!centre || Math.abs(centre.x-10263.355)>1 || Math.abs(centre.y-10776.533)>1 ||
                Math.abs(centre.z-10015.088)>1) { return; }
        var count = 0;
        Entities.findEntities(centre, 350).forEach(function (id) {
            var p = Entities.getEntityProperties(id, ['name','userData']), tag;
            if (!/^TCARS \/ /.test(p.name || '')) { return; }
            try { tag = JSON.parse(p.userData || '{}').tcars; } catch (ignore) { return; }
            if (!tag || tag.kind !== 'track' || tag.version !== 1 ||
                    tag.session !== tag.owner + '/1797592707258/0.9960834731183987') { return; }
            Entities.deleteEntity(id);
            count++;
        });
        if (count) { log('Requested removal of ' + count + ' abandoned Classroom pieces.'); }
    }
    // The headless physics worker cannot fetch GitHub Pages. Install the
    // content-addressed binary once on this domain, then reuse it for every driver.
    var streetPath = '/tcars/' + streetCollision;
    var streetHash = streetCollision.split('/')[1].split('.')[0];
    var pendingStreet = null;
    function prepareStreet(index) {
        if (pendingStreet || session.busy || session.seated) { say('Finish the current action first.'); return; }
        var token = {}, timer;
        pendingStreet = token;
        function active() { return !closed && pendingStreet === token; }
        function finish(error) {
            if (!active()) { return; }
            pendingStreet = null;
            Script.clearTimeout(timer);
            if (error) { say('Street not built: ' + error); return; }
            try {
                log('Street ATP collision verified: ' + streetHash);
                session.build(index);
            } catch (e) { say('Street build failed: ' + e.message); }
        }
        timer = Script.setTimeout(function () { finish('ATP timed out; retry Track 2.'); }, 30000);
        function verify(err, hash) {
            finish(!err && hash === streetHash ? null : 'ATP verification failed: ' + (err || hash));
        }
        function uploaded(err, result) {
            if (!active()) { return; }
            if (err || !result || result.hash !== streetHash) { finish(err || 'collision checksum mismatch'); return; }
            Assets.setMapping(streetPath, streetHash, function (error) {
                if (!active()) { return; }
                if (error) { finish(error); return; }
                Assets.getMapping(streetPath, verify);
            });
        }
        try {
            Assets.getMapping(streetPath, function (err, hash) {
                if (!active()) { return; }
                if (hash) { verify(err, hash); return; }
                if (!Entities.canWriteAssets()) { finish('A world builder must select Track 2 once to install the road.'); return; }
                var x = new XMLHttpRequest();
                requests.push(x);
                x.open('GET', ROOT + streetCollision, true);
                x.responseType = 'arraybuffer';
                x.onreadystatechange = function () {
                    if (!active() || x.readyState !== 4) { return; }
                    if (x.status !== 200 || !x.response || x.response.byteLength !== 262332) {
                        finish('collision download failed: ' + x.status); return;
                    }
                    Assets.putAsset({data:x.response}, uploaded);
                };
                x.send();
            });
        } catch (e) { finish(e.message); }
    }
    function action(mark) {
        if (!ready || !session) { say('Still loading track data; try again. ' + failed.join('; ')); return; }
        try {
            if (mark.indexOf('CAR_') === 0) {
                if (pendingStreet || !session.track || session.busy) { say('Build a track first and wait for it to finish.'); return; }
                var id = carIds[Number(mark.slice(4)) - 1], carIndex = -1;
                for (var c = 0; c < catalog.vehicles.length; c++) {
                    if (catalog.vehicles[c].id === id) { carIndex = c; break; }
                }
                if (carIndex < 0) { throw new Error('Missing car ' + id); }
                var savedPose = {position: {x:MyAvatar.position.x,y:MyAvatar.position.y,z:MyAvatar.position.z},
                    orientation: {x:MyAvatar.orientation.x,y:MyAvatar.orientation.y,z:MyAvatar.orientation.z,w:MyAvatar.orientation.w}};
                session.spawn(carIndex);
                session.enter();
                returnPose = savedPose;
                say('Driving ' + catalog.vehicles[carIndex].name + ' — W/S, A/D, Space missile, Shift handbrake; F exits.');
            } else if (mark.indexOf('TRACK_') === 0) {
                var n = Number(mark.slice(6)) - 1;
                if (n === 4) { say('TRACK 5 reserved: only four working tracks are available.'); return; }
                var trackIndex = -1;
                for (var t = 0; t < catalog.tracks.length; t++) {
                    if (catalog.tracks[t].id === trackIds[n]) { trackIndex = t; break; }
                }
                if (trackIndex < 0) { throw new Error('Track unavailable: ' + trackIds[n]); }
                clearAbandonedClassroom();
                if (trackIds[n] === 'street.json') { prepareStreet(trackIndex); return; }
                pendingStreet = null;
                session.build(trackIndex);
            } else if (mark === 'CLEANUP') {
                pendingStreet = null;
                session.removeTrack();
                clearAbandonedClassroom();
                say('Your TCARS car and track cleaned up. Other players are untouched.');
            }
        } catch (e) { say('Action failed: ' + (e.message || e)); }
    }
    function click(id) {
        if (!consoleID || closed || Date.now() - lastHit < 250) { return; }
        var p = Entities.getEntityProperties(id, ['parentID', 'userData']);
        if (String(p.parentID) !== String(consoleID)) { return; }
        var mark = '';
        try { mark = JSON.parse(p.userData || '{}').tcarsConsoleButton || ''; } catch (e) { return; }
        if (!/^(CAR_0[1-5]|TRACK_0[1-5]|CLEANUP)$/.test(mark)) { return; }
        lastHit = Date.now();
        log('CLICK ' + mark);
        action(mark);
    }
    function exitToConsole() {
        if (!session || !session.seated) { return; }
        session.exit(); // Restore avatar controls, parenting and camera first.
        // Delete only this visitor's vehicle; keep their track and the arcade intact.
        session.removeCar();
        say('Exited and cleaned up your car.');
        if (!returnPose) { say('No console return point recorded.'); return; }
        var target = returnPose;
        // Defer the teleport so the vehicle exit's own goToLocation has finished queuing.
        Script.setTimeout(function () {
            if (closed || !target) { return; }
            try {
                MyAvatar.goToLocation(target.position, true, target.orientation, false);
                say('Returned to TCARS console.');
            } catch (error) { say('Return teleport failed: ' + error.message); }
        }, 200);
    }
    function key(event) {
        if (!session || !session.seated || !event || event.isAutoRepeat || event.isAlt || event.isControl) { return; }
        var k = String(event.text || '').toLowerCase();
        try {
            if (k === ' ' || k === 'space' || event.key === 32) { session.keys.fire = true; }
            else if (k === 'f') { exitToConsole(); }
            else if (k === 'r') { session.reset(false); }
            else if (k === 't') { session.reset(true); }
        } catch (e) { say('Key failed: ' + e.message); }
    }
    function update(dt) {
        if (!session || closed) { return; }
        try { session.update(dt); }
        catch (e) {
            say('Driving update failed: ' + e.message);
            try { session.exit(); } catch (ignored) {}
        }
    }
    this.preload = function (id) {
        consoleID = id;
        closed = false;
        if (connected) { return; }
        try {
            var Catalog = Script.require(ROOT + 'darkride/catalog.js');
            var Session = Script.require(ROOT + 'darkride/session.js?v=9');
            var originals = Script.require(ROOT + 'modules/vehicles.js');
            var tracks = Script.require(ROOT + 'modules/tracks.js');
            catalog = Catalog.make(originals, tracks);
            var manifest = { assets: {} };
            // DriveKeys isn't exposed as a global in DarkRide world scripts; do not try
            // to bypass the viewer's restricted input-capture policy.
            session = new Session({
                Entities: Entities, MyAvatar: MyAvatar, Camera: Camera,
                Controller: Controller, DriveKeys: {},
                Quat: Quat, Uuid: Uuid, Script: Script,
                SoundCache: SoundCache, Audio: Audio, Window: Window, print: print
            }, catalog, manifest, ROOT, function () {});
            session.checkAPI();
            var remaining = 1 + catalog.tracks.length;
            function completed() {
                remaining--;
                if (remaining === 0) {
                    ready = failed.length === 0;
                    say(ready ? 'Console v9 ready: 5 cars, 4 tracks; TRACK 5 reserved.' :
                        'Some data failed to load: ' + failed.join('; '));
                }
            }
            loadJSON('assets/manifest.json', function (error, data) {
                if (error) { failed.push(error); }
                else {
                    manifest.assets = data.assets || {};

                }
                completed();
            });
            catalog.tracks.forEach(function (track) {
                loadJSON('trackzones/' + track.file, function (error, data) {
                    if (error) { failed.push(error); }
                    else {
                        if (track.file === 'school-new.json') {
                            // The route runs across six horizontal desktops, not the room mesh.
                            // Keep the space under each desk open and the gaps between desks intact.
                            data.entities.forEach(function (e) {
                                var d = e.dimensions, pos = e.localPosition;
                                if (/\/desk\.fbx$/i.test(e.modelURL || '')) {
                                    data.entities.push({type:'Box', name:'Classroom desktop', visible:false,
                                        rotation:e.rotation, dimensions:{x:d.x,y:1,z:d.z},
                                        localPosition:{x:pos.x,y:pos.y+d.y/2-0.5,z:pos.z}});
                                } else if (/\/(ruler|book|openbook)\.fbx$/i.test(e.modelURL || '')) {
                                    e.shapeType = 'box';
                                    delete e.compoundShapeURL;
                                }
                            });
                        }
                        // Use the same triangles for driving and picking, not the legacy OBJ hulls.
                        data.entities.forEach(function (e) {
                            if (/\/(streetrtrack|toytrackoct|spacetrack)\.fbx(?:\?|$)/i.test(e.modelURL || '')) {
                                e.shapeType = 'static-mesh';
                                if (track.file === 'street.json') {
                                    e.compoundShapeURL = 'atp:' + streetPath;
                                } else { delete e.compoundShapeURL; }
                            }
                        });
                        if (track.file === 'space.json') { data.entities = data.entities.filter(function (e) { return !(e.modelURL && /\/cars\/spaceship\.fbx(?:\?|$)/i.test(e.modelURL)); }); } track.data = data; }
                    completed();
                });
            });
            Entities.mousePressOnEntity.connect(click);
            Controller.keyPressEvent.connect(key);
            Script.update.connect(update);
            connected = true;
            log('Physical controls connected; per-visitor gameplay test.');
        } catch (e) { say('Startup failed: ' + (e.message || e)); }
    };
    this.unload = function () {
        pendingStreet = null;
        closed = true;
        if (connected) {
            Entities.mousePressOnEntity.disconnect(click);
            Controller.keyPressEvent.disconnect(key);
            Script.update.disconnect(update);
            connected = false;
        }
        requests.forEach(function (x) { try { x.abort(); } catch (e) {} });
        if (session) {
            try { session.cleanup(); } catch (e) { log('Cleanup error: ' + e); }
        }
        consoleID = null;
        session = null;
        returnPose = null;
        ready = false;
    };
});
