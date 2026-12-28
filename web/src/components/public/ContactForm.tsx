"use client";

import { useRef, useState, type FormEvent } from "react";
import { ArrowRight, Check, CheckCircle2 } from "lucide-react";
import { navigation, prefix, words, type Language } from "@/lib/publicLocale";
import { planCodes, selectedOptions } from "../home/contactLink";
import { planNames } from "../home/plans";
import { useInteractive } from "../home/useInteractive";
import { Picker } from "../Picker";
import { contactOptions } from "./contactOptions";

function validPhone(value: string) {
  const stripped = value.replace(/[ ()-]/g, "");
  return /^\+?[0-9]{8,15}$/.test(stripped) && new Set(stripped.replace("+", "")).size > 1;
}
function validEmail(value: string) {
  const [local, domain, ...rest] = value.split("@");
  return (
    !!local &&
    !!domain &&
    !rest.length &&
    local.length <= 64 &&
    !local.startsWith(".") &&
    !local.endsWith(".") &&
    !local.includes("..") &&
    /^[a-zA-Z0-9.!#$%&'*+/=?^_{|}~\x60-]+$/.test(local) &&
    /^(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$/i.test(domain)
  );
}

export function ContactForm({ lang }: { lang: Language }) {
  const ready = useInteractive();
  const t = words(lang);
  const base = prefix(lang);
  const defaults = selectedOptions(ready ? window.location.search : "");
  const labels = contactOptions(lang);
  const [busy, setBusy] = useState(false);
  const [receipt, setReceipt] = useState("");
  const [error, setError] = useState("");
  const [missing, setMissing] = useState("");
  const [topicError, setTopicError] = useState(false);
  const request = useRef("");
  const inFlight = useRef(false);
  const failure = t(
    "접수 여부를 확인하지 못했어요. 입력한 내용은 그대로예요. 다시 눌러 주세요.",
    "We couldn’t confirm receipt. Your entries are still here. Please try again.",
    "暂时无法确认提交结果，内容已保留，请重试。",
    "受付を確認できません。入力内容を残したまま再度お試しください。",
  );

  function validate(input: HTMLElement) {
    if (!(input instanceof HTMLInputElement || input instanceof HTMLTextAreaElement)) return;
    input.setCustomValidity("");
    const v = input.value.trim();
    if (!input.value) return;
    if (input.name === "phone" && !validPhone(v))
      input.setCustomValidity(
        t(
          "연락 가능한 전화번호를 8~15자리로 입력해 주세요.",
          "Enter an 8–15 digit phone number.",
          "请输入 8 至 15 位联系电话。",
          "電話番号は8〜15桁で入力してください。",
        ),
      );
    if (input.name === "email" && !validEmail(v))
      input.setCustomValidity(
        t(
          "이메일 주소를 다시 확인해 주세요.",
          "Check your email address.",
          "请检查电子邮件地址。",
          "メールアドレスをご確認ください。",
        ),
      );
    if (["name", "organization", "message"].includes(input.name) && !/[\p{L}\p{N}]/u.test(v))
      input.setCustomValidity(
        t(
          "글자나 숫자를 포함해 주세요.",
          "Include a letter or a number.",
          "请包含文字或数字。",
          "文字または数字を含めてください。",
        ),
      );
    if (input.name === "message" && v.length < 5)
      input.setCustomValidity(
        t(
          "문의 내용을 5자 이상 입력해 주세요.",
          "Please write at least 5 characters.",
          "请至少输入 5 个字符。",
          "5文字以上で入力してください。",
        ),
      );
  }
  async function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (!ready || inFlight.current) return;
    const form = e.currentTarget;
    form.querySelectorAll<HTMLInputElement | HTMLTextAreaElement>("input, textarea").forEach(validate);
    // The custom pickers use hidden values, so validate them in document
    // order alongside the browser's phone, email and agreement constraints.
    const invalid = form.querySelector("button[data-empty], input:invalid, textarea:invalid");
    if (invalid instanceof HTMLButtonElement) {
      setMissing(invalid.getAttribute("aria-label") ?? "");
      invalid.focus();
      return;
    }
    if (!form.reportValidity()) return;
    const data = new FormData(form);
    const interests = data.getAll("interests");
    if (!interests.length) {
      setTopicError(true);
      form.querySelector<HTMLInputElement>('[name="interests"]')?.focus();
      return;
    }
    const field = (key: string) => String(data.get(key) ?? "").trim();
    setError("");
    setBusy(true);
    inFlight.current = true;
    const controller = new AbortController();
    const timeout = window.setTimeout(() => controller.abort(), 15000);
    try {
      if (!request.current) request.current = crypto.randomUUID();
      const response = await fetch("/v1/inquiries", {
        method: "POST",
        credentials: "omit",
        redirect: "error",
        cache: "no-store",
        referrerPolicy: "origin",
        signal: controller.signal,
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          request_id: request.current,
          language: lang,
          organization: field("organization"),
          category: field("category"),
          name: field("name"),
          email: field("email"),
          phone: field("phone"),
          scale: field("scale"),
          timeline: field("timeline"),
          interests,
          plan: field("plan") || undefined,
          months: Number(field("months")) || undefined,
          message: field("message"),
          consent: data.has("consent"),
        }),
      });
      if (response.status === 429) {
        setError(
          t(
            "짧은 시간에 여러 번 접수했어요. 15분 후 다시 시도해 주세요.",
            "Too many requests. Please try in 15 minutes.",
            "提交过于频繁，请 15 分钟后重试。",
            "15分後に再度お試しください。",
          ),
        );
        return;
      }
      if (response.status === 422 || response.status === 400) {
        setError(
          t(
            "입력 내용을 확인해 주세요. 전화번호, 이메일, 특수 문자를 확인한 뒤 다시 보내 주세요.",
            "Check your contact details and remove any unsupported characters.",
            "请检查联系方式并移除特殊字符后重试。",
            "連絡先と特殊文字をご確認の上、再送してください。",
          ),
        );
        return;
      }
      if (response.status !== 201) throw Error();
      const result: unknown = await response.json();
      if (
        !result ||
        typeof result !== "object" ||
        !("receipt" in result) ||
        typeof result.receipt !== "string" ||
        !/^MP-[0-9A-F]{12}$/.test(result.receipt)
      )
        throw Error();
      form.reset();
      request.current = "";
      setReceipt(result.receipt);
    } catch {
      setError(failure);
    } finally {
      window.clearTimeout(timeout);
      setBusy(false);
      inFlight.current = false;
    }
  }
  const choose = t("선택해 주세요", "Select an option", "请选择", "選択してください");
  function changed() {
    setError("");
    request.current = "";
  }
  const hint = t("선택", "optional", "选填", "任意");
  function select(
    name: string,
    title: string,
    options: Record<string, string>,
    value = "",
    optional = false,
  ) {
    return (
      <label>
        {title}
        {optional && <span> ({hint})</span>}
        <Picker
          name={name}
          label={title}
          defaultValue={value}
          required={!optional}
          errorId={missing === title ? "required-" + name : undefined}
          placeholder={choose}
          options={[
            ...(optional ? [{ value: "", label: t("미정", "Undecided", "未定", "未定") }] : []),
            ...Object.entries(options).map(([value, label]) => ({ value, label })),
          ]}
          onChange={() => {
            if (missing === title) setMissing("");
            changed();
          }}
        />
        {missing === title && <span id={"required-" + name} className="mp-inquiry-required" role="alert">{choose}</span>}
      </label>
    );
  }
  if (receipt)
    return (
      <section
        className="mp-inquiry-receipt"
        tabIndex={-1}
        ref={(el) => {
          el?.focus();
        }}
        role="status"
      >
        <CheckCircle2 aria-hidden size={48} />
        <h2>
          {t(
            "문의가 접수됐어요.",
            "We’ve received your inquiry.",
            "咨询已提交。",
            "お問い合わせを受け付けました。",
          )}
        </h2>
        <p>
          {t(
            "접수번호를 보관해 주세요. 남겨 주신 연락처로 답변드리겠습니다.",
            "Keep this reference number. We’ll use the contact details you provided.",
            "请保存咨询编号，我们将通过您提供的联系方式回复。",
            "受付番号を保管してください。ご記入の連絡先に回答します。",
          )}
        </p>
        <dl>
          <dt>{t("접수번호", "Reference", "咨询编号", "受付番号")}</dt>
          <dd>{receipt}</dd>
        </dl>
        <a href={base || "/"}>
          MovePass <ArrowRight size={20} aria-hidden />
        </a>
      </section>
    );

  return (
    <form
      method="post"
      noValidate
      aria-busy={busy}
      onSubmit={submit}
      key={String(ready)}
      onChange={(e) => {
        validate(e.target);
        if (e.target instanceof HTMLInputElement && e.target.name === "interests") setTopicError(false);
        changed();
      }}
    >
      <noscript>
        {t(
          "도입 문의 접수에는 자바스크립트가 필요합니다.",
          "Enable JavaScript to submit.",
          "请启用 JavaScript。",
          "JavaScriptを有効にしてください。",
        )}
      </noscript>
      <fieldset disabled={!ready || busy} className="mp-inquiry-fields">
        <legend>{t("기관과 담당자", "Organization and contact", "机构和联系人", "施設・担当者")}</legend>
        <p>
          {t(
            "선택 표시가 없는 항목은 모두 입력해 주세요.",
            "All fields are required unless marked optional.",
            "未标注选填的项目均为必填项。",
            "任意の表記がない項目はすべて必須です。",
          )}
        </p>
        <div className="mp-inquiry-pair">
          <label>
            {t("기업·기관명", "Organization", "机构名称", "会社・施設名")}
            <input
              required
              name="organization"
              autoComplete="organization"
              maxLength={100}
              placeholder={t(
                "기업 또는 기관 이름",
                "Organization name",
                "请输入机构名称",
                "会社または施設の名称",
              )}
            />
          </label>
          {select("category", t("기관 유형", "Organization type", "机构类型", "組織の種類"), labels.category)}
          <label>
            {t("담당자 이름", "Full name", "联系人姓名", "お名前")}
            <input
              required
              name="name"
              autoComplete="name"
              maxLength={60}
              placeholder={t("이름을 입력해 주세요", "Your name", "请输入姓名", "ご担当者名")}
            />
          </label>
          <label>
            {t("전화번호", "Phone", "联系电话", "電話番号")}
            <input
              required
              type="tel"
              name="phone"
              autoComplete="tel"
              maxLength={32}
              placeholder={t("연락 가능한 번호", "Phone number", "联系电话", "連絡先電話番号")}
            />
          </label>
          <label className="mp-inquiry-wide">
            {t("이메일", "Email", "电子邮箱", "メールアドレス")}
            <input
              required
              name="email"
              type="email"
              autoComplete="email"
              maxLength={254}
              placeholder="name@example.com"
              spellCheck={false}
            />
          </label>
        </div>
      </fieldset>
      <fieldset disabled={!ready || busy} className="mp-inquiry-fields">
        <legend>{t("도입 계획", "Your plans", "引进计划", "導入のご希望")}</legend>
        <div className="mp-inquiry-pair">
          {select(
            "scale",
            t("예상 이용 인원", "Expected users", "预计使用人数", "利用予定人数"),
            labels.scale,
          )}
          {select(
            "timeline",
            t("도입 희망 시기", "Expected start", "计划引进时间", "導入予定時期"),
            labels.timeline,
          )}
          {select(
            "plan",
            t("관심 요금제", "Plan", "套餐", "料金プラン"),
            Object.fromEntries(planCodes.map((key, i) => [key, planNames(lang)[i] ?? key])),
            defaults.plan,
            true,
          )}
          {select(
            "months",
            t("약정 기간", "Term", "合约期限", "契約期間"),
            { 12: t("1년", "1 year", "1 年", "1年"), 36: t("3년", "3 years", "3 年", "3年") },
            defaults.months?.toString(),
            true,
          )}
        </div>
        <fieldset className="mp-inquiry-topics" aria-describedby={topicError ? "topic-error" : undefined}>
          <legend>
            {t("관심 있는 기능", "Areas of interest", "感兴趣的功能", "ご希望の機能")}{" "}
            <span>{t("1개 이상 선택", "Select at least one", "至少选一项", "1つ以上選択")}</span>
          </legend>
          <div>
            {Object.entries(labels.topics).map(([key, label]) => (
              <label key={key}>
                <input
                  type="checkbox"
                  name="interests"
                  value={key}
                  defaultChecked={defaults.interests?.some((item) => item === key)}
                />
                <Check size={15} aria-hidden />
                {label}
              </label>
            ))}
          </div>
          {topicError && (
            <p id="topic-error" role="alert">
              {t(
                "미정이라면 도입 상담을 선택해 주세요.",
                "Select General advice if unsure.",
                "如未确定，请选择引进咨询。",
                "未定の場合は導入相談を選んでください。",
              )}
            </p>
          )}
        </fieldset>
        <label>
          {t("문의 내용", "Message", "咨询内容", "お問い合わせ内容")}
          <textarea
            name="message"
            required
            rows={5}
            minLength={5}
            maxLength={2000}
            aria-describedby="message-guide"
            placeholder={t(
              "지금은 어떻게 운영하고 계신가요? 필요한 기능이나 궁금한 점을 적어 주세요.",
              "How do you work today? Tell us what you need or ask a question.",
              "请介绍目前的使用场景、希望实现的功能或您的问题。",
              "現在の運営方法やご希望の機能、ご質問をお聞かせください。",
            )}
          />
        </label>
        <p id="message-guide">
          {t(
            "5~2,000자 이내로 작성해 주세요. 이용자 개인정보나 얼굴 정보는 적지 마세요.",
            "5–2,000 characters. Leave out visitors’ personal or biometric data.",
            "5–2,000 字。请勿填写用户个人信息或人脸信息。",
            "5〜2,000文字。利用者の個人情報や顔情報は記載しないでください。",
          )}
        </p>
      </fieldset>
      <div className="mp-inquiry-agreement">
        <label>
          <input name="consent" type="checkbox" required disabled={!ready || busy} />
          {t(
            "개인정보 수집·이용에 동의합니다. (필수)",
            "I agree to the collection and use of my personal data. (Required)",
            "同意收集和使用个人信息（必选）",
            "個人情報の収集・利用に同意します（必須）",
          )}
        </label>
        <p>
          {t(
            "이페이스는 상담과 견적 안내를 위해 위 기관 정보, 이름, 전화번호, 이메일, 도입 계획, 문의 내용과 작성 언어를 수집합니다. 상담을 마치면 파기하며 접수일로부터 최대 90일간 보관합니다. 동의를 거부할 수 있으나 거부 시 접수할 수 없습니다.",
            "efface collects your organization details, name, phone, email, plans, message and language for consultations and quotes. We delete them when the inquiry closes or within 90 days, whichever comes first. You may decline, but we cannot accept the inquiry without consent.",
            "efface 为咨询和报价收集机构信息、姓名、电话、邮箱、引进计划、咨询内容及语言。咨询结束即删除，最长保存 90 天。您可以拒绝同意，但无法提交咨询。",
            "efface は相談と見積もりのために組織情報、氏名、電話、メール、導入計画、相談内容、言語を収集し、相談終了時または受付から90日以内の早い時点で削除します。同意は任意ですが、同意がない場合は送信できません。",
          )}{" "}
          <a href={base + "/policies/privacy"} target="_blank" rel="noreferrer">
            {navigation(lang).privacy}
          </a>
        </p>
      </div>
      {error && <p role="alert">{error}</p>}
      <button type="submit" disabled={!ready || busy}>
        {busy
          ? t("접수 중", "Submitting", "提交中", "送信中")
          : t("도입 문의 보내기", "Submit inquiry", "提交咨询", "送信する")}
        <ArrowRight size={21} aria-hidden />
      </button>
    </form>
  );
}
