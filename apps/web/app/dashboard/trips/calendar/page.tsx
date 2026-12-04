"use client";

import { useState, useEffect } from "react";
import { useRouter } from "next/navigation";
import { ChevronLeft, ChevronRight, CalendarDays, MapPin, Bus, UserRound } from "lucide-react";
import { useLanguage, formatDate } from "@/lib/i18n";
import styles from "./page.module.css";

const API = process.env.NEXT_PUBLIC_API_URL || "http://localhost:4000/api/v1";

const MONTHS = ["Jan","Feb","Mar","Apr","May","Jun","Jul","Aug","Sep","Oct","Nov","Dec"];
const DAYS = ["Sun","Mon","Tue","Wed","Thu","Fri","Sat"];

const STATUS_COLORS: Record<string,string> = {
  scheduled:"#3b82f6", en_route:"#10b981", completed:"#6b7280",
  cancelled:"#ef4444", delayed:"#f59e0b",
};

type ViewMode = "monthly" | "weekly";

function getDaysInMonth(year:number,month:number){return new Date(year,month,0).getDate()}
function monthStartDate(year:number,month:number){
  return `${year}-${String(month).padStart(2,"0")}-01`;
}
function monthEndDate(year:number,month:number){
  const last = new Date(year,month,0);
  return `${last.getFullYear()}-${String(last.getMonth()+1).padStart(2,"0")}-${String(last.getDate()).padStart(2,"0")}`;
}

export default function TripCalendarPage(){
  const router = useRouter();
  const { lang, t } = useLanguage();
  const now=new Date();
  const [year,setYear]=useState(now.getFullYear());
  const [month,setMonth]=useState(now.getMonth()+1);
  const [legs,setLegs]=useState<any[]>([]);
  const [loading,setLoading]=useState(true);
  const [view,setView]=useState<ViewMode>("monthly");

  useEffect(()=>{
    (async()=>{
      try{
        setLoading(true);
        const token=localStorage.getItem("seum_access_token");
        const start=monthStartDate(year,month);
        const end=monthEndDate(year,month);
        const res=await fetch(`${API}/operations/trips/calendar?startDate=${start}&endDate=${end}`,{headers:{Authorization:`Bearer ${token}`}});
        const data=await res.json();
        if(data.success) setLegs(Array.isArray(data.data) ? data.data : []);
      }catch{}finally{setLoading(false)}
    })();
  },[month,year]);

  const daysInMonth=getDaysInMonth(year,month);
  const firstDay=getFirstDayOfMonth(year,month);

  const prevMonth=()=>{if(month===1){setMonth(12);setYear(y=>y-1)}else setMonth(m=>m-1)};
  const nextMonth=()=>{if(month===12){setMonth(1);setYear(y=>y+1)}else setMonth(m=>m+1)};

  const MONTH_LABELS=[t("trips.calendar.mJan"),t("trips.calendar.mFeb"),t("trips.calendar.mMar"),t("trips.calendar.mApr"),t("trips.calendar.mMay"),t("trips.calendar.mJun"),t("trips.calendar.mJul"),t("trips.calendar.mAug"),t("trips.calendar.mSep"),t("trips.calendar.mOct"),t("trips.calendar.mNov"),t("trips.calendar.mDec")];
  const DAY_LABELS_T=[t("trips.calendar.dSun"),t("trips.calendar.dMon"),t("trips.calendar.dTue"),t("trips.calendar.dWed"),t("trips.calendar.dThu"),t("trips.calendar.dFri"),t("trips.calendar.dSat")];
  const VIEW_LABELS: Record<ViewMode,string>={monthly:t("trips.calendar.monthly"),weekly:t("trips.calendar.weekly")};

  const dayLegs=(dateStr:string)=>legs.filter((l:any)=>l.legDate===dateStr || l.scheduledDate===dateStr);

  return(
    <div className={styles.page}>
      <div className={styles.pageHeader}>
        <div>
          <h1 className={styles.pageTitle}>{t("trips.calendar.title")}</h1>
          <p className={styles.pageDesc}>{t("trips.calendar.desc")}</p>
        </div>
        <div className={styles.headerRight}>
          <div className={styles.viewToggle}>
            {(["monthly","weekly"] as ViewMode[]).map(v=>(
              <button key={v} className={`${styles.viewBtn} ${view===v?styles.viewActive:""}`} onClick={()=>setView(v)}>
                {VIEW_LABELS[v]}
              </button>
            ))}
          </div>
          <div className={styles.monthNav}>
            <button className={styles.navBtn} onClick={prevMonth}><ChevronLeft size={18}/></button>
            <span className={styles.monthLabel}>{MONTH_LABELS[month-1]} {year}</span>
            <button className={styles.navBtn} onClick={nextMonth}><ChevronRight size={18}/></button>
          </div>
        </div>
      </div>

      {loading?(
        <div className={styles.loadingState}><div className={styles.spinner}/> {t("trips.calendar.loading")}</div>
      ):legs.length===0?(
        <div className={styles.emptyState}>
          <CalendarDays size={48} style={{opacity:0.3}}/>
          <p>{t("trips.calendar.empty")}</p>
        </div>
      ):(
        <div className={styles.calendarWrap}>
          <div className={styles.calendarGrid} style={{gridTemplateColumns:`140px repeat(${daysInMonth},minmax(60px,1fr))`}}>
            <div className={styles.busLabelCol}/>
            {Array.from({length:daysInMonth},(_,i)=>(
              <div key={i} className={styles.dayHeader}>
                <span className={styles.dayName}>{DAY_LABELS_T[(firstDay+i)%7]}</span>
                <span className={styles.dayNum}>{i+1}</span>
              </div>
            ))}
          </div>

          {/* Legs grouped by day — each leg on its own scheduled date */}
          <div className={styles.calendarGrid} style={{gridTemplateColumns:`140px repeat(${daysInMonth},minmax(60px,1fr))`}}>
            <div className={styles.busLabelCol}>
              <MapPin size={14} style={{color:"var(--color-text-tertiary)"}}/>
              <span className={styles.plateNumber}>{t("trips.calendar.allTrips")}</span>
            </div>
            {Array.from({length:daysInMonth},(_,dayIdx)=>{
              const dateStr=`${year}-${String(month).padStart(2,"0")}-${String(dayIdx+1).padStart(2,"0")}`;
              const dayItems=dayLegs(dateStr);
              return(
                <div key={dayIdx} className={styles.dayCell}>
                  {dayItems.map((t:any)=>(
                    <div key={t.legId || t.id} className={styles.tripBlock}
                      style={{background:STATUS_COLORS[t.legStatus || t.status]||"#3b82f6"}}
                      onClick={()=>router.push(`/dashboard/trips/${t.tripId}`)}
                      title={`${t.origin} → ${t.destination} · ${t.departureTime||""}${t.arrivalTime ? `–${t.arrivalTime}` : ""} · ${t.tripNumber || ""} — ${t.routeName||"—"}`}
                    >
                      <div style={{fontSize:10,fontWeight:700,opacity:0.9}}>{t.legNo||1}</div>
                      <div style={{fontSize:11,whiteSpace:"nowrap",overflow:"hidden",textOverflow:"ellipsis"}}>
                        {t.departureTime?.slice(0,5)||""}{t.arrivalTime ? `–${t.arrivalTime.slice(0,5)}` : ""} {t.routeName||""}
                        {t.tripNumber ? ` · ${t.tripNumber}` : ""}
                      </div>
                      <div style={{fontSize:9,opacity:0.85,marginTop:2}}>
                        {t.origin} → {t.destination}
                      </div>
                    </div>
                  ))}
                </div>
              );
            })}
          </div>
        </div>
      )}
    </div>
  );
}

function getFirstDayOfMonth(year:number,month:number){return new Date(year,month-1,1).getDay()}
