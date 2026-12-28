// Only mounted by the gateway on the unknown-organization page. Never carry
// a query, receipt, invitation or fragment over to a manually entered host.
(() => {
  const form = document.getElementById("mp-address");
  if (!(form instanceof HTMLFormElement)) return;
  const input = form.querySelector("input");
  const message = document.getElementById("mp-message");
  if (!input || !message) return;
  const suffix = ".mvpass.kr";
  const reserved = new Set(["admin", "www", "api", "devices", "mail"]);
  form.addEventListener("submit", event => {
    event.preventDefault();
    const code = input.value.trim().toLowerCase().normalize("NFC")
      .replace(/^https?:\/\//, "").replace(/\.mvpass\.kr(?:\/(?:admin\/?)?)?$/, "");
    try {
      if (!/^[a-z0-9가-힣](?:[a-z0-9가-힣-]{0,61}[a-z0-9가-힣])?$/.test(code)) throw new Error();
      const url = new URL("https://" + code + suffix);
      const label = url.hostname.split(".")[0];
      if (!label || label.length > 63 || reserved.has(label) || url.hostname !== label + suffix) throw new Error();
      if (location.hostname === url.hostname) {
        message.textContent = "현재 주소예요. 다른 주소를 입력해 주세요.";
        input.setAttribute("aria-invalid", "true");
        input.focus();
        return;
      }
      if (location.pathname === "/admin") url.pathname = "/admin";
      location.assign(url.href);
    } catch {
      message.textContent = "기관 주소를 확인해 주세요. 한글, 영문, 숫자, 하이픈만 입력할 수 있어요.";
      input.setAttribute("aria-invalid", "true");
      input.focus();
    }
  });
  input.addEventListener("input", () => {
    input.removeAttribute("aria-invalid");
    message.textContent = "";
  });
  form.hidden = false;
})();
