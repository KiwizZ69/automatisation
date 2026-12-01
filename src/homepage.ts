export const HOMEPAGE_HTML = `<!doctype html>
<html lang="fr">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Excuses-as-a-Service</title>
<style>
  :root { color-scheme: dark; }
  * { box-sizing: border-box; }
  body {
    margin: 0;
    min-height: 100vh;
    display: grid;
    place-items: center;
    background: #0f172a;
    color: #e2e8f0;
    font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace;
  }
  main { max-width: 42rem; padding: 2rem; text-align: center; }
  h1 { font-size: 1.4rem; color: #7dd3fc; margin-bottom: 0.25rem; }
  .subtitle { color: #94a3b8; font-size: 0.85rem; margin-top: 0; }
  #excuse {
    margin: 2rem 0;
    padding: 1.5rem;
    background: #1e293b;
    border: 1px solid #334155;
    border-radius: 0.75rem;
    font-size: 1.25rem;
    min-height: 4rem;
    display: grid;
    place-items: center;
  }
  #votes { color: #94a3b8; font-size: 0.85rem; margin: 0 0 1.5rem; }
  .actions { display: flex; gap: 0.75rem; justify-content: center; }
  button {
    font: inherit;
    padding: 0.6rem 1.2rem;
    border-radius: 0.5rem;
    border: 1px solid #475569;
    background: #1e293b;
    color: #e2e8f0;
    cursor: pointer;
  }
  button:hover { background: #334155; }
  #vote { border-color: #4ade80; color: #4ade80; }
  #vote:hover { background: #14532d; }
  #error { color: #f87171; font-size: 0.85rem; min-height: 1.2rem; margin-top: 1rem; }
</style>
</head>
<body>
<main>
  <h1>Excuses-as-a-Service</h1>
  <p class="subtitle">Le service d'excuses de développeur, propulsé par NestJS.</p>
  <p id="excuse">Chargement…</p>
  <p id="votes"></p>
  <div class="actions">
    <button id="vote" type="button">+1</button>
    <button id="another" type="button">Une autre !</button>
  </div>
  <p id="error"></p>
</main>
<script>
  var excuseEl = document.getElementById('excuse');
  var votesEl = document.getElementById('votes');
  var errorEl = document.getElementById('error');
  var voteBtn = document.getElementById('vote');
  var anotherBtn = document.getElementById('another');
  var current = null;

  function show(excuse) {
    current = excuse;
    excuseEl.textContent = excuse.text;
    votesEl.textContent = excuse.votes + ' vote' + (excuse.votes > 1 ? 's' : '');
    voteBtn.disabled = false;
  }

  function fail(err) {
    errorEl.textContent = 'Oups : ' + err.message;
  }

  function loadRandom() {
    errorEl.textContent = '';
    excuseEl.textContent = 'Chargement…';
    fetch('/excuses/random')
      .then(function (res) { return res.json(); })
      .then(show)
      .catch(fail);
  }

  voteBtn.addEventListener('click', function () {
    if (!current) return;
    voteBtn.disabled = true;
    fetch('/excuses/' + current.id + '/vote', { method: 'POST' })
      .then(function (res) { return res.json(); })
      .then(show)
      .catch(fail);
  });

  anotherBtn.addEventListener('click', loadRandom);

  loadRandom();
</script>
</body>
</html>`;
