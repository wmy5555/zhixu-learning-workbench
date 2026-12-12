import { test } from 'node:test';
import assert from 'node:assert/strict';
import { getFeedMedia } from '../src/feed-media.mjs';
import { article } from '../public/web/feed-article.mjs';

const image = {type:'image',url:'https://pbs.twimg.com/media/test?format=jpg&name=small',alt:'示例配图'};
const video = {type:'video',url:'https://video.twimg.com/ext_tw_video/123/pu/vid/720x720/example.mp4?tag=1',poster:'https://pbs.twimg.com/ext_tw_video_thumb/123/pu/img/v.jpg'};
const reply = (type,status=200) => ({ status, headers:new Headers({'content-type':type}), body:Buffer.from('1234') });

test('媒体只使用经过检查的缓存地址，不携带凭据，不跟随跳转，拒绝越界地址与非媒体响应',async()=>{
  const targets=[];
  const deps={resolve:async url=>{targets.push(url);return url;}, request:async (url,{headers})=>{
    assert.deepEqual(Object.keys(headers),['accept']);
    return reply('image/jpeg');
  }};
  for (const url of ['http://pbs.twimg.com/media/a.jpg','https://invalid.example.org/media/img.png',
    'https://pbs.twimg.com/media/a.jpg?key=untrusted','https://pbs.twimg.com/profile_images/x.png','blob:https://x.com/abc']) {
    await assert.rejects(getFeedMedia({...image,url},'image',null,deps),{code:'MEDIA_UNAVAILABLE'});
  }
  await assert.rejects(getFeedMedia(video,'image',null,deps),{code:'MEDIA_UNAVAILABLE'});
  assert.deepEqual(targets,[]);
  assert.equal((await getFeedMedia(video,'poster',null,deps)).headers['Content-Type'],'image/jpeg');
  assert.equal((await getFeedMedia(image,'image',null,deps)).status,200);
  assert.deepEqual(targets,[video.poster,image.url]);
  for(const entry of [reply('text/html'),reply('image/svg+xml'),reply('image/png',302)]){
    await assert.rejects(getFeedMedia(image,'image',null,{...deps,request:async()=>entry}),{code:'MEDIA_FORMAT'});
  }
});

test('视频可按范围读，限制每段体积并核对原站的响应区间',async()=>{
  const deps={resolve:async url=>url, request:async (url,{headers},max)=>{
    assert.equal(url,video.url);assert.equal(headers.range,'bytes=2-2097153');assert.equal(max,2097152);
    const v = reply('video/mp4',206);v.headers.set('content-range','bytes 2-5/65');return v;
  }};
  const r=await getFeedMedia(video,'video','bytes=2-',deps);
  assert.equal(r.status,206);assert.equal(r.headers['Content-Range'],'bytes 2-5/65');
  await assert.rejects(getFeedMedia(video,'video','bytes=8-7',deps),{code:'INVALID_RANGE'});
  await assert.rejects(getFeedMedia(video,'video','bytes=2-6',{...deps,request:async()=>reply('video/mp4',206)}),{code:'MEDIA_FORMAT'});
});

test('卡片懒加载、原帖播放和站内播放互相区分，页面不直接请求第三方媒体',()=>{
  const card={id:'x-99',source:'x',title:'题目',body:'合成内容',url:'https://x.com/Example/status/99'};
  const render=media=>article({...card,media});
  const html=render([{...image,alt:'" onload="alert(1)'},image]);
  assert.match(html,/loading="lazy"/);
  assert.match(html,/\/api\/reading-feed\/media\/x-99\/1\/image/);
  assert.doesNotMatch(html,/twimg\.com| onload="alert/);
  const poster=render([{...video,url:''}]);
  assert.match(poster,/在 X 播放/);assert.doesNotMatch(poster,/<video/);
  const clip=render([video]);
  assert.match(clip,/<video controls playsinline preload="none"/);
  assert.doesNotMatch(clip,/autoplay|twimg\.com/);
});
