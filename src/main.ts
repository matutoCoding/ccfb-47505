import { RinkScene } from './scene';
import { renderIcePage } from './pages/ice';
import { renderThrowPage, startThrowLoop, stopThrowLoop } from './pages/throw';
import { renderSweepPage } from './pages/sweep';
import { renderReplayPage, stopReplay } from './pages/replay';
import { renderRecordsPage } from './pages/records';

let scene: RinkScene | null = null;
let throwBuilt = false;

function showPage(page: string): void {
  document.querySelectorAll('.page').forEach((p) => p.classList.remove('active'));
  document.getElementById(`page-${page}`)!.classList.add('active');
  document.querySelectorAll('#nav button').forEach((b) => {
    b.classList.toggle('active', (b as HTMLButtonElement).dataset.page === page);
  });

  // 离开页面时停掉各自循环
  stopThrowLoop();
  stopReplay();

  switch (page) {
    case 'ice':
      renderIcePage();
      break;
    case 'throw': {
      if (!scene) {
        scene = new RinkScene(document.getElementById('scene3d')!);
      }
      scene.resize();
      renderThrowPage(scene);
      startThrowLoop(scene);
      throwBuilt = true;
      break;
    }
    case 'sweep':
      renderSweepPage();
      break;
    case 'replay':
      renderReplayPage();
      break;
    case 'records':
      renderRecordsPage();
      break;
  }
}

document.getElementById('nav')!.addEventListener('click', (e) => {
  const btn = (e.target as HTMLElement).closest('button');
  if (!btn) return;
  showPage(btn.dataset.page!);
});

// 默认打开投壶页
showPage('throw');

// 页面隐藏时暂停渲染循环
document.addEventListener('visibilitychange', () => {
  if (document.hidden) {
    stopThrowLoop();
  } else if (throwBuilt && document.getElementById('page-throw')!.classList.contains('active') && scene) {
    startThrowLoop(scene);
  }
});
