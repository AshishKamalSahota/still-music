create table tracks (
 id text primary key, digest text unique not null, title text not null, artist text not null,
 album text, genre text, year text, art text, duration real, corrected boolean default false,
 created_at timestamptz default now()
);
create index track_names on tracks(lower(artist),lower(title));
create table requests (
 id bigint generated always as identity primary key, title text not null, artist text not null,
 album text, source text unique, status text default 'Pending', created_at timestamptz default now()
);
create unique index request_names on requests(lower(trim(artist)),lower(trim(title)));
alter table tracks enable row level security;
alter table requests enable row level security;
