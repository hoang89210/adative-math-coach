-- Classroom: teacher manages a group; students join with a separate code.

create table if not exists amc_classes (
  id uuid primary key,
  join_code text not null unique,
  teacher_code text not null unique,
  name text not null,
  grade_band text,
  jurisdiction text,
  focus_component_id text,
  focus_skill text,
  focus_lesson text,
  created_at timestamptz not null default now()
);

create table if not exists amc_class_learners (
  class_id uuid not null references amc_classes(id) on delete cascade,
  learner_id uuid not null,
  public_code text not null,
  joined_at timestamptz not null default now(),
  primary key (class_id, learner_id)
);

create table if not exists amc_class_assignments (
  id uuid primary key,
  class_id uuid not null references amc_classes(id) on delete cascade,
  component_id text not null,
  skill text not null,
  note text,
  created_at timestamptz not null default now()
);

create index if not exists amc_class_assignments_class_idx
  on amc_class_assignments (class_id, created_at desc);
