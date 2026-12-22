"use client";

import { createContext, useContext, type ReactNode } from "react";
import { accentStyle, defaultBrand, type Branding } from "@/lib/branding";

interface Appearance {
  name:string;
  branding:Branding;
  apply?:(value:Branding)=>void;
}
const Organization=createContext<Appearance>({name:"",branding:defaultBrand});
export const useOrganization=()=>useContext(Organization);

export function OrganizationBrand({name,branding=defaultBrand,apply,children}:Omit<Appearance,"branding">&{branding?:Branding;children:ReactNode}) {
  return <Organization.Provider value={{name,branding,apply}}>
    <div className="organization-brand" data-accent={branding.accent||undefined} style={accentStyle(branding.accent)}>
      {children}
    </div>
  </Organization.Provider>;
}
