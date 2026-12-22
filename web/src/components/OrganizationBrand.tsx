"use client";

import { createContext, useContext, type ReactNode } from "react";
import { accentStyle, defaultBrand, type Branding } from "@/lib/branding";

interface Appearance {
  name:string;
  branding:Branding;
}
const Organization=createContext<Appearance>({name:"",branding:defaultBrand});
export const useOrganization=()=>useContext(Organization);

export function OrganizationBrand({name,branding=defaultBrand,children}:Omit<Appearance,"branding">&{branding?:Branding;children:ReactNode}) {
  return <Organization.Provider value={{name,branding}}>
    <div className="organization-brand" data-accent={branding.accent||undefined} style={accentStyle(branding.accent)}>
      {children}
    </div>
  </Organization.Provider>;
}
