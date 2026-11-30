/// <reference types="astro/client" />

declare namespace App {
  interface Locals {
    lang: import("./i18n").Lang;
    serverObserver: import("./lib/server-observer").ServerObserver | null;
  }
}
