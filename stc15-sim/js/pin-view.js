(function (STC) {
  'use strict';
  STC.createPinView = function (monitor, cpu) {
    const get = id => document.getElementById(id);
    const modes = ['准双向', '推挽输出', '高阻输入', '开漏输出'];
    const buttons = {};
    let selected = 'P1.0';
    for (const name of Object.keys(monitor.pins)) {
      const button = document.createElement('button');
      button.type = 'button';
      button.dataset.pin = name;
      button.append(name, document.createElement('b'));
      button.onclick = () => { selected = name; render(); };
      get('pinBank').append(button);
      buttons[name] = button;
    }
    const clock = get('pinClock');
    clock.oninput = get('pinV').onchange = render;
    const fmt = value => Number(value.toPrecision(5));
    const frequency = hz => hz >= 1e6 ? fmt(hz / 1e6) + ' MHz' : hz >= 1000 ? fmt(hz / 1000) + ' kHz' : fmt(hz) + ' Hz';
    const y = level => level === 'Z' ? 52 : level ? 16 : 88;

    function render() {
      const valid = clock.value && clock.validity.valid;
      const now = monitor.now ? monitor.now() : cpu.cycles;
      const timerOut=selected.startsWith('P3.')&&(cpu.clockMask&(1<<Number(selected[3])));
      const serial = !timerOut&&monitor.uartBaud && (selected === 'P3.0' || selected === 'P3.1');
      const windowClocks = serial ? Math.ceil(12000000 * 12 / monitor.uartBaud()) : Math.max(80,3*(monitor.pins[selected].period||0));
      const axis = document.querySelector('.pin-axis');
      axis.children[0].textContent = '−' + windowClocks + ' T';
      axis.children[1].textContent = '−' + Math.round(windowClocks/2);
      for (const [name, button] of Object.entries(buttons)) {
        const pin = monitor.pins[name];
        const level = pin.level === 'Z' ? 'Z' : pin.level ? 'H' : 'L';
        const v = level === 'Z' ? '未知' : (pin.level ? get('pinV').value : '0') + ' V';
        const m = valid && !(serial && name === selected) && monitor.measure(pin, now, clock.valueAsNumber);
        const freq = m ? frequency(m.hz) : '—';
        if (button.dataset.level !== level) {
          button.dataset.level = level;
          button.lastChild.textContent = level;
        }
        const active = name === selected;
        button.setAttribute('aria-pressed', String(active));
        button.title = name + ' · ' + modes[pin.mode] + ' · ' + v + ' · ' + freq;
        if (!active) continue;
        get('pinTitle').textContent = name + '   ' + level + '   ' + v + '  ·  ' + modes[pin.mode] + '  ·  锁存 ' + pin.latch;
        get('pinStats').textContent = !valid ? '请输入 0.001～100 MHz 的时钟' :
          serial ? 'UART 1 · ' + monitor.uartBaud() + ' baud · 8N1 · 边沿 ' + pin.edges :
          '频率 ' + freq + '   占空比 ' + (m ? fmt(m.duty) + '%' : '—') +
          '   周期 ' + (m ? fmt(m.us) + ' µs' : '—') + '   边沿 ' + pin.edges;
        let path = '';
        for (const point of pin.history) {
          const x = 424 - 400 * (now - point.cycles) / windowClocks;
          if (!path || x <= 24) path = 'M' + Math.max(24, x) + ' ' + y(point.level);
          else path += 'H' + x + 'V' + y(point.level);
        }
        get('pinWave').setAttribute('d', path + 'H424');
      }
    }
    return render;
  };
})(window.STC);
